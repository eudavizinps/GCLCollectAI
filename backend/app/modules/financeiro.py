from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.seguranca import current_user, require
from app.core.storage import change, read
from app.domain.permissoes import require_customer_access, require_record_access, visible_records
from app.domain.comum import audit, get_scoped, new_id, notify, now, scoped
from app.domain.financial import (
    APPROVAL_PCT,
    reserved_titles,
    strictest,
    title_policies,
    title_creditors,
    unavailable_reason,
    break_agreement,
    money,
    set_status,
    simulate,
)

router = APIRouter(tags=["finance"])


class SimulationInput(BaseModel):
    customer_id: str
    receivable_ids: list[str]
    discount_pct: Decimal = Decimal("0")
    down_payment: Decimal = Decimal("0")
    installments: int = Field(1, ge=1, le=60)
    first_due: date
    frequency: str = "mensal"  # validada em simulate
    default_reason: str = ""
    component_discounts: dict[str, Decimal] | None = None
    calc_date: date | None = None


@router.get("/customers/{customer_id}/negotiation-titles")
def negotiation_titles(customer_id: str, user: dict = Depends(current_user)):
    db = read()
    customer = require_customer_access(db, user, customer_id)
    tenant_id = user["tenant_id"]
    titles = [t for t in visible_records(db, "receivables", user) if t["customer_id"] == customer_id]
    contracts = {c["id"]: c for c in visible_records(db, "contracts", user)}
    reserved = reserved_titles(db, tenant_id)
    return {
        "customer": {"id": customer_id, "name": customer.get("name", "")},
        "titles": [
            {**{key: t.get(key) for key in ("id", "number", "due_date", "balance")},
             "contract": contracts.get(t.get("contract_id"), {}).get("number"),
             "creditor": creditor.get("name"), "unavailable": unavailable_reason(t, reserved)}
            for t, creditor in zip(titles, title_creditors(db, tenant_id, customer, titles))
        ],
    }


@router.get("/customers/{customer_id}/negotiation-limits")
def negotiation_limits(
    customer_id: str, ids: list[str] = Query(), user: dict = Depends(current_user), calc_date: date | None = None
):
    db = read()
    customer = require_customer_access(db, user, customer_id)
    titles = [t for t in visible_records(db, "receivables", user)
              if t["customer_id"] == customer_id and t["id"] in ids]
    if len(titles) != len(set(ids)):
        raise HTTPException(404, "Título não encontrado para este cliente")
    policies = title_policies(db, user["tenant_id"], customer, titles, calc_date=calc_date)
    limits = strictest([rules for rules, _ in policies])
    return {**{key: str(value) for key, value in limits.items()}, "approval_pct": str(APPROVAL_PCT),
            "campaigns": [applied for _, applied in policies if applied]}


def simulate_selection(db: dict, user: dict, payload: SimulationInput):
    require_customer_access(db, user, payload.customer_id)
    visible = {t["id"] for t in visible_records(db, "receivables", user)
               if t["customer_id"] == payload.customer_id}
    if not visible.issuperset(payload.receivable_ids):
        raise HTTPException(404, "Título não encontrado para este cliente")
    return simulate(db, user["tenant_id"], reserved=reserved_titles(db, user["tenant_id"]), **payload.model_dump())


@router.post("/negotiations/simulate")
def simulate_api(payload: SimulationInput, user: dict = Depends(current_user)):
    return simulate_selection(read(), user, payload)


@router.post("/negotiations")
def create_negotiation(
    payload: SimulationInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    def operation(db):
        result = simulate_selection(db, user, payload)
        item = {
            "id": new_id(),
            "tenant_id": user["tenant_id"],
            **result,
            "created_at": now(),
            "created_by": user["id"],
        }
        set_status(item, "pending_approval" if result["requires_approval"] else "draft", user["name"])
        db["records"].setdefault("negotiations", []).append(item)
        audit(db, user, "create", "negotiations", item["id"])
        if result["requires_approval"]:
            notify(
                db,
                user["tenant_id"],
                "Negociação aguarda aprovação",
                "/app/negociacoes",
            )
        return item

    return change(operation)


class DecisionInput(BaseModel):
    reason: str = ""


@router.post("/negotiations/{item_id}/approve")
def approve(item_id: str, user: dict = Depends(require("admin", "supervisor"))):
    def operation(db):
        item = get_scoped(db, "negotiations", item_id, user["tenant_id"])
        if item["status"] != "pending_approval":
            raise HTTPException(409, "Negociação não aguarda aprovação")
        set_status(item, "approved", user["name"])
        audit(db, user, "approve", "negotiations", item_id)
        return item

    return change(operation)


@router.post("/negotiations/{item_id}/reject")
def reject(
    item_id: str,
    payload: DecisionInput,
    user: dict = Depends(require("admin", "supervisor")),
):
    if not payload.reason.strip():
        raise HTTPException(422, "Informe o motivo")

    def operation(db):
        item = get_scoped(db, "negotiations", item_id, user["tenant_id"])
        if item["status"] != "pending_approval":
            raise HTTPException(409, "Negociação não aguarda aprovação")
        set_status(item, "rejected", user["name"], payload.reason)
        item["rejection_reason"] = payload.reason
        audit(db, user, "reject", "negotiations", item_id, payload.reason)
        return item

    return change(operation)


def settlement_dues(item: dict, titles: list[dict], memory: dict) -> list[Decimal]:
    """Quanto cada título passa a dever no acordo."""
    if all("net" in memory.get(t["id"], {}) for t in titles):
        return [money(memory[t["id"]]["net"]) for t in titles]
    # proposta anterior à composição por título: rateia pelo valor atualizado, se houver
    weights = [money(memory.get(t["id"], {}).get("updated", t["balance"])) for t in titles]
    total = money(item["total"])
    dues = [(total * weight / sum(weights)).quantize(Decimal("0.01")) for weight in weights[:-1]]
    return [*dues, total - sum(dues)]


@router.post("/negotiations/{item_id}/accept")
def accept(
    item_id: str, user: dict = Depends(require("admin", "supervisor", "operator"))
):
    def operation(db):
        item = require_record_access(db, "negotiations", item_id, user)
        if item["status"] not in ("draft", "approved", "counter_offer"):
            raise HTTPException(409, "Negociação não pode ser aceita")
        if item["schedule"][0]["due_date"] < date.today().isoformat():
            raise HTTPException(409, "Proposta vencida: cancele e simule novamente")
        titles = [
            get_scoped(db, "receivables", title_id, user["tenant_id"])
            for title_id in item["receivable_ids"]
        ]
        # a ordem gravada no acordo é a do abatimento: vencimento mais antigo primeiro
        titles.sort(key=lambda t: (t.get("due_date", ""), t["id"]))
        memory = {row["receivable_id"]: row for row in item.get("titles", [])}
        for title in titles:
            row = memory.get(title["id"])
            if title.get("status") in ("paid", "disputed", "in_agreement") or (
                row and money(row["balance"]) != money(title["balance"])
            ):
                raise HTTPException(409, "Os títulos mudaram desde a simulação: cancele e simule novamente")
        set_status(item, "accepted", user["name"])
        dues = settlement_dues(item, titles, memory)
        allocations = []
        for title, due in zip(titles, dues):
            old_balance = money(title["balance"])
            # encargos podem deixar o valor acordado acima do saldo original
            adjustment = due - old_balance
            if adjustment >= 0:
                title["charges"] = str(money(title.get("charges", "0")) + adjustment)
            else:
                title["discount"] = str(money(title.get("discount", "0")) - adjustment)
            title["balance"] = str(due)
            title["status"] = "in_agreement"
            allocations.append(
                {
                    "receivable_id": title["id"],
                    "original_balance": str(old_balance),
                    "settlement_due": str(due),
                }
            )
        agreement = {
            "id": new_id(),
            "tenant_id": user["tenant_id"],
            "number": f"AC-{len(scoped(db, 'agreements', user['tenant_id']))+1:05d}",
            "negotiation_id": item_id,
            "customer_id": item["customer_id"],
            "receivable_ids": [title["id"] for title in titles],
            "title_allocations": allocations,
            "total": item["total"],
            "paid": "0.00",
            "balance": item["total"],
            "status": "active",
            "schedule": [{**s, "paid": "0.00"} for s in item["schedule"]],
            "frequency": item.get("frequency", "mensal"),
            "default_reason": item.get("default_reason", ""),
            "created_at": now(),
        }
        db["records"].setdefault("agreements", []).append(agreement)
        item["agreement_id"] = agreement["id"]
        audit(db, user, "accept", "negotiations", item_id)
        notify(
            db,
            user["tenant_id"],
            "Novo acordo criado",
            f"/app/acordos/{agreement['id']}",
        )
        return agreement

    return change(operation)


class CounterInput(BaseModel):
    discount_pct: Decimal = Decimal("0")
    down_payment: Decimal = Decimal("0")
    installments: int = Field(1, ge=1, le=60)
    first_due: date
    note: str = Field(max_length=500)


@router.post("/negotiations/{item_id}/counter")
def counter_offer(
    item_id: str,
    payload: CounterInput,
    user: dict = Depends(require("admin", "supervisor")),
):
    if not payload.note.strip():
        raise HTTPException(422, "Informe o motivo")

    def operation(db):
        item = get_scoped(db, "negotiations", item_id, user["tenant_id"])
        if item["status"] != "pending_approval":
            raise HTTPException(409, "Negociação não aguarda aprovação")
        # condições novas, mesmos títulos; o servidor recalcula tudo
        item.update(simulate(
            db, user["tenant_id"], item["customer_id"], item["receivable_ids"],
            frequency=item.get("frequency", "mensal"),
            default_reason=item.get("default_reason", ""),
            **payload.model_dump(exclude={"note"}),
        ))
        set_status(item, "counter_offer", user["name"], payload.note.strip())
        audit(db, user, "counter", "negotiations", item_id, payload.note.strip())
        return item

    return change(operation)


@router.post("/negotiations/{item_id}/cancel")
def cancel(
    item_id: str,
    payload: DecisionInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    if not payload.reason.strip():
        raise HTTPException(422, "Informe o motivo")

    def operation(db):
        item = require_record_access(db, "negotiations", item_id, user)
        if item["status"] not in ("draft", "pending_approval", "approved", "counter_offer"):
            raise HTTPException(409, "Negociação não pode ser cancelada")
        set_status(item, "cancelled", user["name"], payload.reason.strip())
        audit(db, user, "cancel", "negotiations", item_id, payload.reason.strip())
        return item

    return change(operation)


class DueDateInput(BaseModel):
    due_date: date
    reason: str = Field(max_length=500)


@router.post("/agreements/{item_id}/installments/{number}/due")
def change_due_date(
    item_id: str,
    number: int,
    payload: DueDateInput,
    user: dict = Depends(require("admin", "supervisor")),
):
    if not payload.reason.strip():
        raise HTTPException(422, "Informe o motivo")

    def operation(db):
        agreement = get_scoped(db, "agreements", item_id, user["tenant_id"])
        if agreement["status"] != "active":
            raise HTTPException(409, "Somente acordo ativo pode ser alterado")
        schedule = agreement["schedule"]
        index = next((i for i, p in enumerate(schedule) if p["number"] == number), None)
        if index is None:
            raise HTTPException(404, "Parcela não encontrada")
        part = schedule[index]
        if money(part["paid"]) >= money(part["amount"]):
            raise HTTPException(409, "Parcela já paga")
        new = payload.due_date.isoformat()
        # a ordem das parcelas define a alocação dos pagamentos
        if payload.due_date < date.today() or (index and new <= schedule[index - 1]["due_date"]) or (
            index + 1 < len(schedule) and new >= schedule[index + 1]["due_date"]
        ):
            raise HTTPException(422, "Vencimento deve ficar entre hoje e as parcelas vizinhas")
        agreement.setdefault("history", []).append({
            "at": now(), "by": user["name"], "number": number,
            "from": part["due_date"], "to": new, "reason": payload.reason.strip(),
        })
        part["due_date"] = new
        audit(db, user, "due_date", "agreements", item_id, payload.reason.strip())
        return agreement

    return change(operation)


def open_amount(agreement: dict, number: int) -> Decimal:
    part = next((p for p in agreement["schedule"] if p["number"] == number), None)
    if not part:
        raise HTTPException(422, "Parcela não encontrada")
    return money(part["amount"]) - money(part["paid"])


class BreakInput(BaseModel):
    reason: str
    note: str = Field("", max_length=500)


@router.post("/agreements/{item_id}/break")
def break_agreement_api(
    item_id: str,
    payload: BreakInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    def operation(db):
        agreement = require_record_access(db, "agreements", item_id, user)
        break_agreement(
            db, agreement, user["tenant_id"], payload.reason, payload.note.strip(), user["name"]
        )
        audit(db, user, "break", "agreements", item_id, payload.reason)
        return agreement

    return change(operation)


class PaymentInput(BaseModel):
    agreement_id: str
    amount: Decimal
    method: str
    reference: str = ""
    installment: int | None = None


def register_payment(
    db: dict, user: dict, agreement: dict, amount, method: str,
    reference: str = "", installment: int | None = None, extra: dict | None = None,
) -> dict:
    """Pagamento pendente de confirmação; `extra` marca a origem (lançamento interno quando vazio)."""
    amount = money(amount)
    if (
        agreement["status"] != "active"
        or amount <= 0
        or amount > money(agreement["balance"])
    ):
        raise HTTPException(422, "Pagamento excede o saldo ou acordo está inativo")
    if method not in (
        "pix",
        "boleto",
        "transferencia",
        "cartao",
        "dinheiro",
        "outro",
    ):
        raise HTTPException(422, "Método inválido")
    if installment is not None and amount > open_amount(agreement, installment):
        raise HTTPException(422, "Pagamento excede o valor em aberto da parcela")
    item = {
        "id": new_id(),
        "tenant_id": user["tenant_id"],
        "agreement_id": agreement["id"],
        "customer_id": agreement["customer_id"],
        "amount": str(amount),
        "method": method,
        "reference": reference,
        "installment": installment,
        "status": "pending",
        "created_at": now(),
        **(extra or {}),
    }
    db["records"].setdefault("payments", []).append(item)
    audit(db, user, "create", "payments", item["id"], "Pagamento demonstrativo")
    return item


@router.post("/payments")
def create_payment(
    payload: PaymentInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    def operation(db):
        agreement = require_record_access(db, "agreements", payload.agreement_id, user)
        return register_payment(
            db, user, agreement, payload.amount, payload.method, payload.reference, payload.installment
        )

    return change(operation)


def confirm_in(db: dict, user: dict, item_id: str):
    payment = get_scoped(db, "payments", item_id, user["tenant_id"])
    if payment["status"] == "confirmed":
        return payment
    if payment["status"] != "pending":
        raise HTTPException(409, "Pagamento não pode ser confirmado")
    agreement = get_scoped(
        db, "agreements", payment["agreement_id"], user["tenant_id"]
    )
    amount = money(payment["amount"])
    if amount > money(agreement["balance"]):
        raise HTTPException(409, "Saldo insuficiente para confirmação")
    chosen = payment.get("installment")
    if chosen is not None and amount > open_amount(agreement, chosen):
        raise HTTPException(409, "A parcela escolhida não comporta mais este valor")
    agreement["paid"] = str(money(agreement["paid"]) + amount)
    agreement["balance"] = str(money(agreement["balance"]) - amount)
    agreement["status"] = "paid" if money(agreement["balance"]) == 0 else "active"
    remaining = amount
    installment_allocations = []
    # a parcela escolhida recebe primeiro; as demais seguem a ordem
    for installment in sorted(agreement["schedule"], key=lambda p: p["number"] != chosen):
        due = money(installment["amount"]) - money(installment["paid"])
        allocated = min(remaining, due)
        installment["paid"] = str(money(installment["paid"]) + allocated)
        if allocated:
            installment_allocations.append(
                {"number": installment["number"], "amount": str(allocated)}
            )
        remaining -= allocated
        if remaining == 0:
            break
    remaining = amount
    allocations = []
    for title_id in agreement["receivable_ids"]:
        title = get_scoped(db, "receivables", title_id, user["tenant_id"])
        allocated = min(remaining, money(title["balance"]))
        title["balance"] = str(money(title["balance"]) - allocated)
        title["status"] = "paid" if money(title["balance"]) == 0 else "in_agreement"
        if allocated:
            allocations.append(
                {"receivable_id": title_id, "amount": str(allocated)}
            )
        remaining -= allocated
        if remaining == 0:
            break
    payment["allocations"] = allocations
    payment["installment_allocations"] = installment_allocations
    payment["status"] = "confirmed"
    payment["confirmed_at"] = now()
    audit(db, user, "confirm", "payments", item_id)
    notify(
        db,
        user["tenant_id"],
        "Pagamento demonstrativo confirmado",
        "/app/pagamentos",
    )
    return payment


@router.post("/payments/{item_id}/confirm")
def confirm_payment(item_id: str, user: dict = Depends(require("admin", "supervisor"))):
    return change(lambda db: confirm_in(db, user, item_id))


def restore_after_break(db: dict, tenant_id: str, agreement: dict, reversed_payment: dict) -> None:
    confirmed = [p for p in scoped(db, "payments", tenant_id)
                 if p["agreement_id"] == agreement["id"] and p["status"] == "confirmed"]
    originals = {a["receivable_id"]: money(a["original_balance"]) for a in agreement["title_allocations"]}
    for allocation in reversed_payment.get("allocations", []):
        title_id = allocation["receivable_id"]
        title = get_scoped(db, "receivables", title_id, tenant_id)
        if title.get("status") == "in_agreement":
            raise HTTPException(409, "Título já está em outro acordo: quebre-o antes de estornar")
        paid = sum((money(a["amount"]) for p in confirmed for a in p.get("allocations", [])
                    if a["receivable_id"] == title_id), Decimal("0.00"))
        before = max(originals[title_id] - paid, Decimal("0.00"))
        after = max(originals[title_id] - paid + money(allocation["amount"]), Decimal("0.00"))
        title["balance"] = str(money(title["balance"]) + after - before)
        title["status"] = "paid" if money(title["balance"]) == 0 else "open"


def reverse_in(db: dict, user: dict, item_id: str):
    payment = get_scoped(db, "payments", item_id, user["tenant_id"])
    if payment["status"] != "confirmed":
        raise HTTPException(409, "Somente pagamento confirmado pode ser estornado")
    agreement = get_scoped(
        db, "agreements", payment["agreement_id"], user["tenant_id"]
    )
    amount = money(payment["amount"])
    agreement["paid"] = str(money(agreement["paid"]) - amount)
    agreement["balance"] = str(money(agreement["balance"]) + amount)
    broken = agreement["status"] == "broken"
    if broken:
        # acordo quebrado continua quebrado; os títulos voltam a "original menos o que segue pago"
        restore_after_break(db, user["tenant_id"], agreement, payment)
    else:
        agreement["status"] = "active"
    for allocation in payment.get("installment_allocations", []):
        installment = next(
            part
            for part in agreement["schedule"]
            if part["number"] == allocation["number"]
        )
        installment["paid"] = str(
            money(installment["paid"]) - money(allocation["amount"])
        )
    for allocation in [] if broken else payment.get("allocations", []):
        title = get_scoped(
            db, "receivables", allocation["receivable_id"], user["tenant_id"]
        )
        title["balance"] = str(
            money(title["balance"]) + money(allocation["amount"])
        )
        title["status"] = "in_agreement"
    payment["status"] = "reversed"
    payment["reversed_at"] = now()
    audit(db, user, "reverse", "payments", item_id)
    return payment


@router.post("/payments/{item_id}/reverse")
def reverse_payment(item_id: str, user: dict = Depends(require("admin", "supervisor"))):
    return change(lambda db: reverse_in(db, user, item_id))
