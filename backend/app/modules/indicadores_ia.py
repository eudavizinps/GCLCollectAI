from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.core.configuracao import AI_PROVIDER
from app.core.seguranca import current_user, require
from app.core.storage import change, read
from app.domain.permissoes import require_customer_access
from app.domain.comum import audit, get_scoped, new_id, now, scoped
from app.domain.financial import money, percent, simulate, strictest, title_rules

router = APIRouter(tags=["insights"])


def overview(
    db: dict,
    tenant_id: str,
    days: int | None = None,
    creditor_id: str | None = None,
    portfolio_id: str | None = None,
) -> dict:
    portfolios = scoped(db, "portfolios", tenant_id)
    if creditor_id:
        get_scoped(db, "creditors", creditor_id, tenant_id)
        portfolios = [item for item in portfolios if item["creditor_id"] == creditor_id]
    if portfolio_id:
        get_scoped(db, "portfolios", portfolio_id, tenant_id)
        portfolios = [item for item in portfolios if item["id"] == portfolio_id]
    allowed_portfolios = {item["id"] for item in portfolios}
    titles = [
        item
        for item in scoped(db, "receivables", tenant_id)
        if not (creditor_id or portfolio_id)
        or item.get("portfolio_id") in allowed_portfolios
    ]
    title_ids = {item["id"] for item in titles}
    agreements = [
        item
        for item in scoped(db, "agreements", tenant_id)
        if any(title_id in title_ids for title_id in item["receivable_ids"])
    ]
    agreement_ids = {item["id"] for item in agreements}
    payments = [
        item
        for item in scoped(db, "payments", tenant_id)
        if item["agreement_id"] in agreement_ids
    ]
    negotiations = [
        item
        for item in scoped(db, "negotiations", tenant_id)
        if any(title_id in title_ids for title_id in item["receivable_ids"])
    ]
    if days:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        payments = [
            item
            for item in payments
            if item.get("confirmed_at", item["created_at"]) >= cutoff
        ]
        negotiations = [item for item in negotiations if item["created_at"] >= cutoff]

    def payment_value(payment: dict) -> Decimal:
        if creditor_id or portfolio_id:
            return sum(
                (
                    money(item["amount"])
                    for item in payment.get("allocations", [])
                    if item["receivable_id"] in title_ids
                ),
                Decimal("0"),
            )
        return money(payment["amount"])

    recovered = sum(
        (payment_value(p) for p in payments if p["status"] == "confirmed"), Decimal("0")
    )
    active_title_ids = {
        title_id
        for agreement in agreements
        if agreement["status"] == "active"
        for title_id in agreement["receivable_ids"]
    }
    outstanding = sum(
        (
            money(title["balance"])
            for title in titles
            if title["id"] in active_title_ids
        ),
        Decimal("0"),
    )
    unnegotiated = sum(
        (
            money(title["balance"])
            for title in titles
            if title.get("status") != "paid" and title["id"] not in active_title_ids
        ),
        Decimal("0"),
    )
    overdue = [
        t
        for t in titles
        if t.get("status") != "paid"
        and t.get("due_date", "9999") < date.today().isoformat()
    ]
    by_portfolio = defaultdict(Decimal)
    for title in titles:
        by_portfolio[title.get("portfolio_id", "Sem carteira")] += money(
            title["balance"]
        )
    trend = defaultdict(Decimal)
    for payment in payments:
        if payment["status"] == "confirmed":
            trend[payment["confirmed_at"][:7]] += payment_value(payment)
    denominator = recovered + outstanding + unnegotiated
    return {
        "total_collection": str(outstanding + unnegotiated),
        "recovered": str(recovered),
        "delinquent_customers": len({t["customer_id"] for t in overdue}),
        "active_agreements": sum(a["status"] == "active" for a in agreements),
        "broken_agreements": sum(a["status"] == "broken" for a in agreements),
        "overdue_titles": len(overdue),
        "recovery_rate": (
            round(float(recovered / denominator * 100), 1) if denominator else 0
        ),
        "active_negotiations": sum(
            n["status"] in ("draft", "pending_approval", "approved", "counter_offer")
            for n in negotiations
        ),
        "by_portfolio": [
            {"id": key, "value": str(value)} for key, value in by_portfolio.items()
        ],
        "trend": [
            {"month": key, "value": str(value)} for key, value in sorted(trend.items())
        ],
    }


@router.get("/dashboard/overview")
def dashboard(
    days: int | None = Query(default=None, ge=1, le=3650),
    creditor_id: str | None = None,
    portfolio_id: str | None = None,
    user: dict = Depends(require("admin", "supervisor")),
):
    return overview(read(), user["tenant_id"], days, creditor_id, portfolio_id)


# Brasil sem horário de verão desde 2019; evita depender de tzdata no Windows.
BR_TZ = timezone(timedelta(hours=-3))
PROMISE_WINDOW_DAYS = 30
MAX_PERIOD_DAYS = 366


def _local_day(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(BR_TZ).date().isoformat()


def promise_status(o: dict, confirmed: list[dict], today_iso: str) -> str:
    """Cumprida: pagamento confirmado do cliente entre a promessa e a data prometida.

    Com títulos ligados à promessa, só conta o pagamento que os abateu.
    """
    titles = set(o.get("receivable_ids") or ())
    kept = any(
        p["customer_id"] == o["customer_id"]
        and (
            not titles
            or not p.get("allocations")
            or any(a["receivable_id"] in titles for a in p["allocations"])
        )
        and o["at"] <= p["confirmed_at"]
        and _local_day(p["confirmed_at"]) <= o["promise_date"]
        for p in confirmed
    )
    return "kept" if kept else "broken" if o["promise_date"] < today_iso else "pending"


def operator_overview(
    db: dict,
    user: dict,
    today: date | None = None,
    start: date | None = None,
    end: date | None = None,
) -> dict:
    """Produtividade do próprio usuário no período (padrão: hoje)."""
    tenant_id = user["tenant_id"]
    today = today or datetime.now(BR_TZ).date()
    today_iso = today.isoformat()
    end = end or today
    start = start or end
    if start > end or (end - start).days >= MAX_PERIOD_DAYS:
        raise HTTPException(422, "Período inválido")

    def in_period(iso: str) -> bool:
        return start.isoformat() <= _local_day(iso) <= end.isoformat()

    calls = [
        o
        for o in scoped(db, "occurrences", tenant_id)
        if o.get("operator_id") == user["id"] and o.get("at")
    ]
    period_calls = [o for o in calls if in_period(o["at"])]
    timed = [int(o["duration_seconds"]) for o in period_calls if "duration_seconds" in o]
    contacts = sum(o.get("result") == "com_contato" for o in period_calls)
    # o gráfico nunca mostra menos de 7 dias
    first = min(start, end - timedelta(days=6))
    days = [(first + timedelta(days=i)).isoformat() for i in range((end - first).days + 1)]
    per_day = defaultdict(lambda: [0, 0])
    for o in calls:
        day = _local_day(o["at"])
        per_day[day][0] += 1
        per_day[day][1] += o.get("result") == "com_contato"

    confirmed = [
        p
        for p in scoped(db, "payments", tenant_id)
        if p["status"] == "confirmed" and p.get("confirmed_at")
    ]
    window = (today - timedelta(days=PROMISE_WINDOW_DAYS)).isoformat()
    promises = {"pending": 0, "kept": 0, "broken": 0}
    for o in calls:
        if o.get("promise_date") and _local_day(o["at"]) >= window:
            promises[promise_status(o, confirmed, today_iso)] += 1
    promised = [money(o["promise_amount"]) for o in period_calls if o.get("promise_date")]

    my_negotiations = {
        n["id"]
        for n in scoped(db, "negotiations", tenant_id)
        if n.get("created_by") == user["id"]
    }
    agreements = [
        a
        for a in scoped(db, "agreements", tenant_id)
        if a.get("negotiation_id") in my_negotiations and in_period(a["created_at"])
    ]
    # um dia só: por hora de Brasília; período maior: por dia
    one_day = start == end
    buckets = {} if one_day else {
        (start + timedelta(days=i)).isoformat(): [0, Decimal("0.00")]
        for i in range((end - start).days + 1)
    }
    for a in agreements:
        local = datetime.fromisoformat(a["created_at"]).astimezone(BR_TZ)
        key = f"{local.hour:02d}h" if one_day else local.date().isoformat()
        bucket = buckets.setdefault(key, [0, Decimal("0.00")])
        bucket[0] += 1
        bucket[1] += money(a["total"])
    agreed = sum((money(a["total"]) for a in agreements), Decimal("0.00"))
    cent = Decimal("0.01")
    names = {c["id"]: c["name"] for c in scoped(db, "customers", tenant_id)}
    recent = sorted(calls, key=lambda o: o["at"], reverse=True)[:10]
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "calls": len(period_calls),
        "contacts": contacts,
        "contact_rate": round(contacts / len(period_calls) * 100, 1) if period_calls else 0,
        "avg_seconds": round(sum(timed) / len(timed)) if timed else 0,
        "daily_average": round(sum(per_day[d][0] for d in days) / len(days), 1),
        "promised": str(sum(promised, Decimal("0.00"))),
        "promise_count": len(promised),
        "promises": promises,
        "agreements": len(agreements),
        "agreements_total": str(agreed),
        "agreement_average": str(
            (agreed / len(agreements)).quantize(cent) if agreements else Decimal("0.00")
        ),
        "agreements_per_day": round(len(agreements) / ((end - start).days + 1), 1),
        "agreement_series": [
            {"label": key, "count": count, "total": str(total)}
            for key, (count, total) in sorted(buckets.items())
        ],
        "days": [{"day": d, "calls": per_day[d][0], "contacts": per_day[d][1]} for d in days],
        "recent": [
            {
                "id": o["id"],
                "at": o["at"],
                "customer_id": o["customer_id"],
                "customer": names.get(o["customer_id"], ""),
                "type": o.get("type"),
                "result": o.get("result"),
                "duration_seconds": o.get("duration_seconds"),
            }
            for o in recent
        ],
    }


@router.get("/dashboard/operator")
def operator_dashboard(
    start: date | None = None, end: date | None = None, user: dict = Depends(current_user)
):
    return operator_overview(read(), user, start=start, end=end)

class AIInput(BaseModel):
    customer_id: str | None = None
    question: str = ""
    message_type: str = "primeiro_contato"
    channel: str = "email"
    tone: str = "cordial"
    receivable_ids: list[str] = []


@router.get("/ai/status")
def ai_status(user: dict = Depends(current_user)):
    return {
        "provider": AI_PROVIDER,
        "mode": "Modo demonstrativo" if AI_PROVIDER == "demo" else "Indisponível",
        "available": AI_PROVIDER == "demo",
    }


@router.post("/ai/{agent}")
def run_agent(agent: str, payload: AIInput, user: dict = Depends(current_user)):
    if agent not in (
        "analyze-customer",
        "suggest-negotiation",
        "generate-message",
        "management-query",
    ):
        raise HTTPException(404, "Agente não encontrado")
    if AI_PROVIDER != "demo":
        raise HTTPException(503, "Provedor externo ainda não configurado")
    if user["role"] == "operator" and agent == "management-query":
        raise HTTPException(403, "Agente gerencial indisponível para operadores")
    db = read()
    tenant_id = user["tenant_id"]
    customer = (
        require_customer_access(db, user, payload.customer_id)
        if payload.customer_id
        else None
    )
    if agent != "management-query" and not customer:
        raise HTTPException(422, "Selecione um cliente")
    if agent == "analyze-customer":
        titles = [
            t
            for t in scoped(db, "receivables", tenant_id)
            if t["customer_id"] == customer["id"]
        ]
        occurrences = [
            o
            for o in scoped(db, "occurrences", tenant_id)
            if o["customer_id"] == customer["id"]
        ]
        overdue = sum(
            t.get("due_date", "9999") < date.today().isoformat() for t in titles
        )
        result = {
            "summary": f"{customer['name']} possui {len(titles)} título(s), {overdue} vencido(s) e {len(occurrences)} ocorrência(s).",
            "recommendations": [
                "Confirmar dados de contato antes da abordagem",
                "Revisar títulos e histórico antes de propor condições",
                "Usar o simulador oficial para qualquer proposta",
            ],
            "missing": [
                label
                for label, key in (("e-mail", "email"), ("telefone", "phone"))
                if not customer.get(key)
            ],
        }
    elif agent == "suggest-negotiation":
        ids = (
            payload.receivable_ids
            or [
                t["id"]
                for t in scoped(db, "receivables", tenant_id)
                if t["customer_id"] == customer["id"] and money(t["balance"]) > 0
            ][:2]
        )
        if not ids:
            raise HTTPException(422, "Cliente sem título elegível")
        # a proposta sugerida precisa caber nas regras do credor
        chosen = [get_scoped(db, "receivables", i, tenant_id) for i in ids]
        limits = strictest(title_rules(db, tenant_id, customer, chosen))
        discount = min(Decimal("10"), *(limits[k] for k in limits if k.startswith("max_discount_")))
        down = Decimal("0")
        if limits["min_down_pct"]:
            total = sum((money(t["balance"]) for t in chosen), Decimal("0"))
            down = percent(total * 2, limits["min_down_pct"])  # folga para os encargos
        proposal = None
        for count in sorted({min(n, int(limits["max_installments"])) for n in (3, 2, 1)}, reverse=True):
            try:
                proposal = simulate(
                    db,
                    tenant_id,
                    customer["id"],
                    ids,
                    discount,
                    down,
                    count,
                    date.today() + timedelta(days=7),
                )
                break
            except HTTPException as error:
                if error.status_code != 422 or "Parcela mínima" not in str(
                    error.detail
                ):
                    raise
        if proposal is None:
            raise HTTPException(
                422, "Nenhuma proposta elegível para os títulos selecionados"
            )
        result = {
            "summary": "Proposta demonstrativa calculada pelo serviço financeiro oficial.",
            "proposal": proposal,
        }
    elif agent == "generate-message":
        if payload.message_type not in (
            "primeiro_contato",
            "lembrete",
            "proposta",
            "confirmacao",
            "vencimento",
            "retorno",
        ):
            raise HTTPException(422, "Tipo de mensagem inválido")
        result = {
            "message": f"Olá, {customer['name']}. Entramos em contato para conversar sobre uma pendência registrada em nossa carteira. Se desejar, podemos apresentar as informações e alternativas disponíveis. Responda por este canal no melhor horário para você. Atenciosamente, equipe de atendimento.",
            "channel": payload.channel,
            "notice": "Rascunho demonstrativo. Nenhuma mensagem foi enviada.",
        }
    else:
        metrics = overview(db, tenant_id)
        question = payload.question.strip()
        if not question:
            raise HTTPException(422, "Informe uma pergunta")
        normalized = question.casefold()
        if "carteira" in normalized:
            if "recuper" in normalized:
                recovered_by_portfolio = defaultdict(Decimal)
                titles_by_id = {
                    title["id"]: title for title in scoped(db, "receivables", tenant_id)
                }
                for payment in scoped(db, "payments", tenant_id):
                    if payment["status"] == "confirmed":
                        for allocation in payment.get("allocations", []):
                            title = titles_by_id.get(allocation["receivable_id"])
                            if title:
                                recovered_by_portfolio[
                                    title.get("portfolio_id", "Sem carteira")
                                ] += money(allocation["amount"])
                ranking = sorted(
                    recovered_by_portfolio.items(),
                    key=lambda item: item[1],
                    reverse=True,
                )
                portfolio = (
                    get_scoped(db, "portfolios", ranking[0][0], tenant_id)
                    if ranking and ranking[0][0] != "Sem carteira"
                    else None
                )
                answer = (
                    f"A carteira com maior valor recuperado é {portfolio['name']}, com R$ {ranking[0][1]}."
                    if portfolio
                    else "Não há recuperação por carteira registrada nesta empresa."
                )
            else:
                ranking = sorted(
                    metrics["by_portfolio"],
                    key=lambda item: Decimal(item["value"]),
                    reverse=True,
                )
                portfolio = (
                    get_scoped(db, "portfolios", ranking[0]["id"], tenant_id)
                    if ranking and ranking[0]["id"] != "Sem carteira"
                    else None
                )
                answer = (
                    f"A carteira com maior saldo em cobrança é {portfolio['name']}, com R$ {ranking[0]['value']}."
                    if portfolio
                    else "Não há carteiras com saldo nesta empresa."
                )
        elif "acordo" in normalized:
            answer = f"Há {metrics['active_agreements']} acordos ativos nesta empresa."
        elif "título" in normalized or "vencid" in normalized:
            answer = f"Há {metrics['overdue_titles']} títulos vencidos nesta empresa."
        elif "recuper" in normalized or "pagamento" in normalized:
            answer = f"O total recuperado em pagamentos confirmados é R$ {metrics['recovered']}."
        else:
            answer = f"Resumo disponível: R$ {metrics['recovered']} recuperados, {metrics['active_agreements']} acordos ativos e {metrics['overdue_titles']} títulos vencidos."
        result = {"answer": answer, "metrics": metrics, "question": question}

    def record(store):
        execution = {
            "id": new_id(),
            "tenant_id": tenant_id,
            "agent": agent,
            "user_id": user["id"],
            "customer_id": payload.customer_id,
            "mode": "demo",
            "result": result,
            "created_at": now(),
        }
        store["records"].setdefault("ai_executions", []).append(execution)
        audit(store, user, "execute", "ai", execution["id"], agent)
        return execution

    return change(record)
