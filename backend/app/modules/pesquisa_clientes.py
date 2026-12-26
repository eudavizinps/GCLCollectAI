"""Busca de clientes com filtros aplicados somente aos registros visíveis na sessão."""

from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.seguranca import current_user
from app.core.storage import change, read
from app.domain.comum import audit, get_scoped, is_suspended, new_id, now, scoped
from app.domain.contacts import contacts_of
from app.domain.permissoes import operator_portfolio_ids, operator_team_id, visible_records
from app.domain.promessas import BR_TZ, local_day as _local_day, reconcile_promises
from app.modules.instrumentos import with_status

router = APIRouter(tags=["customers"])
PRIORITY_TAG = "prioridade"
DO_NOT_CALL_TAG = "não ligar"


def digits(value: str) -> str:
    return "".join(char for char in value if char.isdigit())


def customer_stage(customer: dict, contacted: bool) -> str:
    """Suspensão vigente vence; depois o estágio gravado; senão, novo até o primeiro acionamento."""
    if is_suspended(customer, datetime.now(BR_TZ).date().isoformat()):
        return "suspenso"
    return customer.get("stage") or ("andamento" if contacted else "novo")


def build_queue(db: dict, user: dict, now: datetime) -> dict:
    """Fila do usuário e seus agendamentos pendentes. `now` é o horário de Brasília sem fuso.

    Ordem: retornos vencidos ou de hoje, promessas quebradas, marcador prioridade,
    maior atraso. Quem já foi acionado hoje vai para o fim.
    """
    tenant_id = user["tenant_id"]
    today_iso = now.date().isoformat()
    now_iso = now.isoformat(timespec="minutes")
    customers = {c["id"]: c for c in scoped(db, "customers", tenant_id)}
    if user["role"] == "operator":
        portfolios = operator_portfolio_ids(db, user)
        customers = {i: c for i, c in customers.items() if c.get("portfolio_id") in portfolios}

    open_titles: dict[str, list[dict]] = {}
    for title in visible_records(db, "receivables", user):
        if Decimal(str(title.get("balance", "0"))) > 0:
            open_titles.setdefault(title["customer_id"], []).append(title)
    last: dict[str, dict] = {}
    occurrences = [o for o in scoped(db, "occurrences", tenant_id) if o.get("at")]
    reconciled = reconcile_promises(occurrences, scoped(db, "payments", tenant_id), today_iso)
    overdue = {}
    agenda = []
    for o in sorted(occurrences, key=lambda o: o["at"]):
        customer_id = o["customer_id"]
        last[customer_id] = o
        assessment = reconciled.get(o["id"])
        if not assessment:
            continue
        if assessment["promise_overdue"]:
            previous = overdue.get(customer_id)
            if not previous or o["promise_date"] < previous["promise_date"]:
                overdue[customer_id] = o
        if (customer_id in customers and o.get("operator_id") == user["id"]
                and assessment["promise_status"] not in ("kept", "late") and not assessment["promise_replaced"]):
            agenda.append({"id": o["id"], "customer_id": customer_id, "customer": customers[customer_id]["name"],
                           "callback_at": "", "promise_date": o["promise_date"],
                           "promise_amount": o.get("promise_amount"), **assessment})

    ranked = []
    for customer_id, customer in customers.items():
        titles = open_titles.get(customer_id)
        tags = customer.get("tags", [])
        if (
            not titles
            or customer_stage(customer, False) in ("suspenso", "finalizado")
            or DO_NOT_CALL_TAG in tags
            or (user["role"] == "operator" and customer.get("operator_id") not in (None, "", user["id"]))
        ):
            continue
        latest = last.get(customer_id)
        missed = overdue.get(customer_id)
        callback = str((latest or {}).get("callback_at", ""))[:16]
        called_today = bool(latest) and _local_day(latest["at"]) == today_iso
        due_dates = [date.fromisoformat(t["due_date"]) for t in titles if t.get("due_date")]
        delay = max((now.date() - min(due_dates)).days, 0) if due_dates else 0
        if callback and (callback <= now_iso or (callback[:10] == today_iso and not called_today)):
            rank, order, reason = 0, callback, "retorno"
        elif called_today:
            rank, order, reason = 4, latest["at"], "acionado_hoje"
        elif missed:
            rank, order, reason = 1, missed["promise_date"], "promessa_quebrada"
        elif PRIORITY_TAG in tags:
            rank, order, reason = 2, "", "prioridade"
        else:
            rank, order, reason = 3, "", ""
        item = {"id": customer_id, "name": customer.get("name", ""), "titles": len(titles),
                "delay_days": delay, "reason": reason}
        if missed:
            item.update(reconciled[missed["id"]])
        ranked.append(((rank, order, -delay, item["name"]), item))

    scheduled = {item["id"]: item for item in agenda}
    for customer_id, o in last.items():
        if customer_id not in customers or o.get("operator_id") != user["id"] or not o.get("callback_at"):
            continue
        if o["id"] in scheduled:
            scheduled[o["id"]]["callback_at"] = o["callback_at"]
        else:
            agenda.append({"id": o["id"], "customer_id": customer_id, "customer": customers[customer_id]["name"],
                           "callback_at": o["callback_at"], "promise_date": "", "promise_amount": None})
    agenda.sort(key=lambda a: a["callback_at"] or a["promise_date"])
    return {"items": [item for _, item in sorted(ranked, key=lambda r: r[0])], "agenda": agenda}


@router.get("/queue")
def collection_queue(user: dict = Depends(current_user)):
    return build_queue(read(), user, datetime.now(BR_TZ).replace(tzinfo=None))


@router.get("/customers/{customer_id}/record")
def customer_record(customer_id: str, user: dict = Depends(current_user)):
    db = read()
    tenant_id = user["tenant_id"]
    customer = get_scoped(db, "customers", customer_id, tenant_id)
    portfolio = next(
        (item for item in scoped(db, "portfolios", tenant_id) if item["id"] == customer.get("portfolio_id")),
        None,
    )
    creditor = next(
        (item for item in scoped(db, "creditors", tenant_id) if item["id"] == (portfolio or {}).get("creditor_id")),
        None,
    )
    related = {
        resource: [item for item in scoped(db, resource, tenant_id) if item.get("customer_id") == customer_id]
        for resource in ("contracts", "receivables", "agreements", "payments", "occurrences", "messages", "payment_instruments")
    }
    titles = related["receivables"]
    open_titles = [item for item in titles if Decimal(str(item.get("balance", "0"))) > 0]
    balance = sum((Decimal(str(item.get("balance", "0"))) for item in open_titles), Decimal("0"))
    paid = sum(
        (Decimal(str(item.get("amount", "0"))) for item in related["payments"] if item.get("status") == "confirmed"),
        Decimal("0"),
    )
    due_dates = [date.fromisoformat(item["due_date"]) for item in open_titles if item.get("due_date")]
    due_date = min(due_dates) if due_dates else None
    today = date.today()
    active_agreement = any(item.get("status") == "active" for item in related["agreements"])
    status = (
        "agreement" if active_agreement else
        "no_debt" if not titles else
        "paid" if not open_titles else
        "overdue" if due_date and due_date < today else
        "due_today" if due_date == today else "collection"
    )
    assessments = reconcile_promises(related["occurrences"], related["payments"], datetime.now(BR_TZ).date().isoformat())
    related["occurrences"] = [{**o, **assessments.get(o["id"], {})} for o in related["occurrences"]]
    related["payment_instruments"] = [with_status(i) for i in related["payment_instruments"]]
    for resource in ("contracts", "receivables", "agreements", "payments", "occurrences"):
        related[resource].sort(key=lambda item: item.get("at", item.get("created_at", "")), reverse=True)
    return {
        "customer": {**customer, "contacts": contacts_of(customer)},
        "portfolio": {"id": portfolio["id"], "name": portfolio.get("name", "")} if portfolio else None,
        "creditor": {
            "id": creditor["id"],
            "name": creditor.get("name", ""),
            "payment_instructions": creditor.get("payment_instructions", ""),
        } if creditor else None,
        "can_manage": user["role"] != "operator"
        or customer.get("portfolio_id") in operator_portfolio_ids(db, user),
        **related,
        "summary": {
            "balance": str(balance.quantize(Decimal("0.01"))),
            "paid": str(paid.quantize(Decimal("0.01"))),
            "total": str((balance + paid).quantize(Decimal("0.01"))),
            "due_date": due_date.isoformat() if due_date else None,
            "delay_days": max((today - due_date).days, 0) if due_date else 0,
            "status": status,
            "stage": customer_stage(customer, bool(related["occurrences"])),
        },
    }


@router.get("/customers/search")
def search_customers(
    q: str = "",
    name: str = "",
    document: str = "",
    contract: str = "",
    phone: str = "",
    creditor_id: str = "",
    portfolio_id: str = "",
    collection_status: str = "",
    agreement_status: str = "",
    stage: str = "",
    qualification: str = "",
    tag: str = "",
    due_from: date | None = None,
    due_to: date | None = None,
    amount_from: Decimal | None = Query(None, ge=0),
    amount_to: Decimal | None = Query(None, ge=0),
    delay_from: int | None = Query(None, ge=0),
    delay_to: int | None = Query(None, ge=0),
    operator_id: str = "",  # "none" = sem operador
    team_id: str = "",
    callback: str = Query("", pattern="^(|sim|atrasado|nao)$"),
    promise: str = Query("", pattern="^(|pending|kept|broken|partial|late|review|overdue|none)$"),
    idle_days: int | None = Query(None, ge=0),
    called_today: str = Query("", pattern="^(|sim|nao)$"),
    sort: str = Query("due_asc", pattern="^(due_asc|due_desc|name|amount_desc|delay_desc)$"),
    page: int = Query(1, ge=1),
    size: int = Query(10, ge=1, le=100),
    user: dict = Depends(current_user),
):
    db = read()
    customers = visible_records(db, "customers", user)
    tenant_id = user["tenant_id"]
    portfolios = {item["id"]: item for item in scoped(db, "portfolios", tenant_id)}
    creditors = {item["id"]: item for item in scoped(db, "creditors", tenant_id)}
    contracts = scoped(db, "contracts", tenant_id)
    receivables = scoped(db, "receivables", tenant_id)
    agreements = scoped(db, "agreements", tenant_id)
    occurrences = scoped(db, "occurrences", tenant_id)
    contacted = {item.get("customer_id") for item in occurrences}
    last: dict[str, dict] = {}
    now_br = datetime.now(BR_TZ).replace(tzinfo=None)
    assessments = reconcile_promises(occurrences, scoped(db, "payments", tenant_id), now_br.date().isoformat()) if promise else {}
    matching_customers = set()
    with_promises = set()
    for o in sorted((o for o in occurrences if o.get("at")), key=lambda o: o["at"]):
        last[o["customer_id"]] = o
        assessment = assessments.get(o["id"])
        if assessment:
            with_promises.add(o["customer_id"])
            if (assessment["promise_status"] == promise or (promise == "review" and assessment["promise_review"])
                    or (promise == "overdue" and assessment["promise_overdue"])):
                matching_customers.add(o["customer_id"])
    manageable_portfolios = operator_portfolio_ids(db, user) if user["role"] == "operator" else None
    today = date.today()
    results = []

    for customer in customers:
        portfolio = portfolios.get(customer.get("portfolio_id"), {})
        creditor = creditors.get(portfolio.get("creditor_id"), {})
        customer_contracts = [item for item in contracts if item.get("customer_id") == customer["id"]]
        customer_titles = [item for item in receivables if item.get("customer_id") == customer["id"]]
        open_titles = [item for item in customer_titles if Decimal(str(item.get("balance", "0"))) > 0]
        due_dates = [date.fromisoformat(item["due_date"]) for item in open_titles if item.get("due_date")]
        due_date = min(due_dates) if due_dates else None
        amount = sum((Decimal(str(item.get("balance", "0"))) for item in open_titles), Decimal("0"))
        delay = max((today - due_date).days, 0) if due_date else 0
        customer_agreements = [item for item in agreements if item.get("customer_id") == customer["id"]]
        found = {item.get("status") for item in customer_agreements}
        agreement = next((s for s in ("active", "broken", "paid") if s in found), "none")
        status = (
            "agreement" if agreement == "active" else
            "paid" if not open_titles else
            "overdue" if due_date and due_date < today else
            "due_today" if due_date == today else "collection"
        )

        phones = [c["value"] for c in contacts_of(customer) if c["kind"] == "phone"]
        searchable = " ".join((
            str(customer.get("name", "")), str(customer.get("document", "")),
            *phones,
            " ".join(str(item.get("number", "")) for item in customer_contracts),
        ))
        numeric_match = len(digits(q)) >= 6 and any(
            digits(q) in digits(value)
            for value in (str(customer.get("document", "")), *phones)
        )
        if q and q.casefold() not in searchable.casefold() and not numeric_match:
            continue
        if name and name.casefold() not in str(customer.get("name", "")).casefold():
            continue
        if document and digits(document) not in digits(str(customer.get("document", ""))):
            continue
        if contract and not any(contract.casefold() in str(item.get("number", "")).casefold() for item in customer_contracts):
            continue
        if phone and not any(digits(phone) in digits(value) for value in phones):
            continue
        if creditor_id and creditor.get("id") != creditor_id:
            continue
        if portfolio_id and portfolio.get("id") != portfolio_id:
            continue
        if collection_status and status != collection_status:
            continue
        if agreement_status and agreement != agreement_status:
            continue
        customer_stage_value = customer_stage(customer, customer["id"] in contacted)
        if stage and customer_stage_value != stage:
            continue
        if qualification and customer.get("qualification") != qualification:
            continue
        if tag and tag.casefold().strip() not in customer.get("tags", []):
            continue
        if due_from and (not due_date or due_date < due_from):
            continue
        if due_to and (not due_date or due_date > due_to):
            continue
        if amount_from is not None and amount < amount_from:
            continue
        if amount_to is not None and amount > amount_to:
            continue
        if delay_from is not None and delay < delay_from:
            continue
        if delay_to is not None and delay > delay_to:
            continue

        assigned = customer.get("operator_id") or "none"
        if operator_id and assigned != operator_id:
            continue
        if team_id and portfolio.get("team_id") != team_id:
            continue
        latest = last.get(customer["id"])
        scheduled = str((latest or {}).get("callback_at", ""))[:16]
        if callback == "sim" and not scheduled:
            continue
        if callback == "nao" and scheduled:
            continue
        if callback == "atrasado" and not (scheduled and scheduled < now_br.isoformat(timespec="minutes")):
            continue
        if promise == "none" and customer["id"] in with_promises:
            continue
        if promise and promise != "none" and customer["id"] not in matching_customers:
            continue
        idle = (
            (now_br.date() - date.fromisoformat(_local_day(latest["at"]))).days if latest else None
        )
        # nunca acionado conta como parado há qualquer tempo
        if idle_days is not None and idle is not None and idle < idle_days:
            continue
        if called_today and (idle == 0) != (called_today == "sim"):
            continue

        results.append({
            "id": customer["id"],
            "name": customer.get("name", ""),
            "customer_status": customer.get("status", "active"),
            "document": customer.get("document", ""),
            "phone": customer.get("phone", ""),
            "contract": next(
                (item.get("number", "") for item in customer_contracts if contract.casefold() in str(item.get("number", "")).casefold()),
                customer_contracts[0].get("number", "") if customer_contracts else "",
            ),
            "creditor": creditor.get("name", ""),
            "portfolio": portfolio.get("name", ""),
            "amount": str(amount.quantize(Decimal("0.01"))),
            "due_date": due_date.isoformat() if due_date else None,
            "delay_days": delay,
            "status": status,
            "agreement_status": agreement,
            "stage": customer_stage_value,
            "qualification": customer.get("qualification", ""),
            "tags": customer.get("tags", []),
            "can_manage": manageable_portfolios is None or customer.get("portfolio_id") in manageable_portfolios,
        })

    if sort == "name":
        results.sort(key=lambda item: item["name"].casefold())
    elif sort == "amount_desc":
        results.sort(key=lambda item: Decimal(item["amount"]), reverse=True)
    elif sort == "delay_desc":
        results.sort(key=lambda item: item["delay_days"], reverse=True)
    else:
        results.sort(key=lambda item: item["due_date"] or ("0000-00-00" if sort == "due_desc" else "9999-12-31"), reverse=sort == "due_desc")

    return {
        "items": results[(page - 1) * size : page * size],
        "total": len(results), "page": page, "size": size,
        "creditors": sorted(
            [{"id": item["id"], "name": item.get("name", "")} for item in creditors.values()],
            key=lambda item: item["name"].casefold(),
        ),
        "tags": sorted({t for c in customers for t in c.get("tags", [])}),
        "teams": [{"id": t["id"], "name": t.get("name", "")} for t in scoped(db, "teams", tenant_id)],
        "operators": sorted(
            [
                {"id": u["id"], "name": u.get("name", ""), "team_id": operator_team_id(db, u)}
                for u in db.get("users", [])
                if u["tenant_id"] == tenant_id and u["role"] == "operator" and u.get("active", True)
            ],
            key=lambda item: item["name"].casefold(),
        ),
        "portfolios": sorted(
            [
                {"id": item["id"], "name": item.get("name", ""), "team_id": item.get("team_id")}
                for item in portfolios.values()
            ],
            key=lambda item: item["name"].casefold(),
        ),
    }


class SavedFilterInput(BaseModel):
    name: str = Field(max_length=60)
    filters: dict[str, str] = Field(max_length=40)
    public: bool = False


def _can_delete(item: dict, user: dict) -> bool:
    return item["user_id"] == user["id"] or (item["public"] and user["role"] != "operator")


@router.get("/saved-filters")
def saved_filters(user: dict = Depends(current_user)):
    return [
        {"id": f["id"], "name": f["name"], "filters": f["filters"], "public": f["public"],
         "can_delete": _can_delete(f, user)}
        for f in sorted(
            scoped(read(), "saved_filters", user["tenant_id"]), key=lambda f: f["name"].casefold()
        )
        if f["public"] or f["user_id"] == user["id"]
    ]


@router.post("/saved-filters")
def save_filter(payload: SavedFilterInput, user: dict = Depends(current_user)):
    name = " ".join(payload.name.split())
    if not name or any(len(value) > 100 for value in payload.filters.values()):
        raise HTTPException(422, "Filtro inválido")
    if payload.public and user["role"] == "operator":
        raise HTTPException(403, "Somente supervisor publica filtros")

    def operation(db):
        # o mesmo nome do mesmo usuário substitui o filtro anterior
        item = next(
            (f for f in scoped(db, "saved_filters", user["tenant_id"])
             if f["user_id"] == user["id"] and f["name"].casefold() == name.casefold()),
            None,
        )
        if not item:
            item = {"id": new_id(), "tenant_id": user["tenant_id"], "user_id": user["id"],
                    "created_at": now()}
            db["records"].setdefault("saved_filters", []).append(item)
        item.update(name=name, filters=payload.filters, public=payload.public)
        audit(db, user, "save", "saved_filters", item["id"])
        return {"id": item["id"]}

    return change(operation)


@router.post("/saved-filters/{item_id}/delete")
def delete_filter(item_id: str, user: dict = Depends(current_user)):
    def operation(db):
        item = get_scoped(db, "saved_filters", item_id, user["tenant_id"])
        if not _can_delete(item, user):
            raise HTTPException(404, "Registro não encontrado")
        db["records"]["saved_filters"].remove(item)
        audit(db, user, "delete", "saved_filters", item_id)
        return {"deleted": True}

    return change(operation)
