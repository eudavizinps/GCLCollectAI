"""Authoritative Decimal calculations shared by API and demo agents."""

from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from fastapi import HTTPException

from app.domain.comum import get_scoped, now

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
FINE_PCT = Decimal("2")  # multa única sobre o saldo vencido
MONTHLY_INTEREST_PCT = Decimal("1")  # juros de mora ao mês, pro rata dia
FEES_PCT = Decimal("10")  # honorários sobre saldo + multa + juros
INTERVAL_DAYS = {"mensal": 30, "quinzenal": 15, "semanal": 7}
DEFAULT_REASONS = (
    "desemprego",
    "reducao_renda",
    "doenca",
    "esquecimento",
    "discordancia",
    "outro",
)
BREAK_REASONS = ("atraso_parcela", "desistencia", "renegociacao", "outro")


def money(value) -> Decimal:
    try:
        result = Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)
    except Exception:
        raise HTTPException(422, "Valor monetário inválido")
    if not result.is_finite():
        raise HTTPException(422, "Valor monetário inválido")
    return result


def charges(balance: Decimal, due_date: date, today: date) -> dict:
    """Encargos de um título vencido; título em dia não tem encargos."""
    days = max((today - due_date).days, 0)
    if not days:
        return {"days_late": 0, "fine": ZERO, "interest": ZERO, "fees": ZERO}
    fine = (balance * FINE_PCT / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    interest = (balance * MONTHLY_INTEREST_PCT / 100 * days / 30).quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    fees = ((balance + fine + interest) * FEES_PCT / 100).quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    return {"days_late": days, "fine": fine, "interest": interest, "fees": fees}


def simulate(
    db: dict,
    tenant_id: str,
    customer_id: str,
    receivable_ids: list[str],
    discount_pct: Decimal,
    down_payment: Decimal,
    installments: int,
    first_due: date,
    frequency: str = "mensal",
    default_reason: str = "",
) -> dict:
    get_scoped(db, "customers", customer_id, tenant_id)
    if not receivable_ids or len(set(receivable_ids)) != len(receivable_ids):
        raise HTTPException(422, "Selecione títulos distintos")
    if not 1 <= installments <= 12:
        raise HTTPException(422, "Parcelamento máximo: 12")
    today = date.today()
    if first_due < today:
        raise HTTPException(422, "Vencimento inicial no passado")
    if discount_pct < 0 or discount_pct > 30:
        raise HTTPException(422, "Desconto permitido até 30%, sujeito a aprovação")
    if frequency not in INTERVAL_DAYS:
        raise HTTPException(422, "Periodicidade inválida")
    if default_reason and default_reason not in DEFAULT_REASONS:
        raise HTTPException(422, "Motivo de inadimplência inválido")
    titles = [
        get_scoped(db, "receivables", title_id, tenant_id)
        for title_id in receivable_ids
    ]
    if any(
        t["customer_id"] != customer_id
        or t.get("status") in ("paid", "disputed")
        or money(t["balance"]) <= 0
        for t in titles
    ):
        raise HTTPException(422, "Título não elegível")
    original = sum((money(t["balance"]) for t in titles), ZERO)
    per_title = [
        charges(money(t["balance"]), date.fromisoformat(t["due_date"]), today)
        for t in titles
    ]
    fine = sum((c["fine"] for c in per_title), ZERO)
    interest = sum((c["interest"] for c in per_title), ZERO)
    fees = sum((c["fees"] for c in per_title), ZERO)
    updated = original + fine + interest + fees
    discount = (updated * discount_pct / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    total = updated - discount
    down_payment = money(down_payment)
    if down_payment < 0 or down_payment > total:
        raise HTTPException(422, "Entrada inválida")
    remaining = total - down_payment
    if remaining == 0:
        raise HTTPException(
            422, "A entrada não pode quitar integralmente uma proposta parcelada"
        )
    if remaining and remaining / installments < Decimal("50"):
        raise HTTPException(422, "Parcela mínima: R$ 50,00")
    base = (remaining / installments).quantize(CENT, rounding=ROUND_HALF_UP)
    amounts = [base] * installments
    amounts[-1] = remaining - sum(amounts[:-1])
    interval = INTERVAL_DAYS[frequency]
    schedule = []
    if down_payment:
        schedule.append(
            {
                "number": 0,
                "due_date": first_due.isoformat(),
                "amount": str(down_payment),
            }
        )
    for index, amount in enumerate(amounts):
        due = first_due + timedelta(days=interval * (index + (1 if down_payment else 0)))
        schedule.append(
            {"number": index + 1, "due_date": due.isoformat(), "amount": str(amount)}
        )
    return {
        "customer_id": customer_id,
        "receivable_ids": receivable_ids,
        "original": str(original),
        "fine": str(fine),
        "interest": str(interest),
        "fees": str(fees),
        "updated": str(updated),
        "discount_pct": str(discount_pct),
        "discount": str(discount),
        "total": str(total),
        "down_payment": str(down_payment),
        "installments": installments,
        "frequency": frequency,
        "default_reason": default_reason,
        "schedule": schedule,
        "requires_approval": discount_pct > 20,
        "policy": (
            "Títulos vencidos: multa de 2%, juros de 1% ao mês pro rata e honorários de 10%. "
            "Desconto sobre o valor atualizado: até 20%; até 30% com aprovação; "
            "até 12 parcelas; mínimo R$ 50 por parcela."
        ),
    }


def break_agreement(db: dict, agreement: dict, tenant_id: str, reason: str, note: str) -> None:
    """Desfaz o acordo: títulos voltam ao saldo original menos o que foi pago neles."""
    if agreement["status"] != "active":
        raise HTTPException(409, "Somente acordo ativo pode ser quebrado")
    if reason not in BREAK_REASONS:
        raise HTTPException(422, "Motivo de quebra inválido")
    if any(
        p["agreement_id"] == agreement["id"] and p["status"] == "pending"
        for p in db["records"].get("payments", [])
        if p["tenant_id"] == tenant_id
    ):
        raise HTTPException(409, "Confirme ou estorne os pagamentos pendentes antes da quebra")
    for allocation in agreement["title_allocations"]:
        title = get_scoped(db, "receivables", allocation["receivable_id"], tenant_id)
        original = money(allocation["original_balance"])
        settlement = money(allocation["settlement_due"])
        paid = settlement - money(title["balance"])
        # desfaz o ajuste feito no aceite: encargos somados ou desconto concedido
        adjustment = settlement - original
        if adjustment >= 0:
            title["charges"] = str(money(title.get("charges", "0")) - adjustment)
        else:
            title["discount"] = str(money(title.get("discount", "0")) + adjustment)
        title["balance"] = str(max(original - paid, ZERO))
        title["status"] = "paid" if money(title["balance"]) == 0 else "open"
    agreement["status"] = "broken"
    agreement["break_reason"] = reason
    agreement["break_note"] = note
    agreement["broken_at"] = now()
    negotiation = next(
        (
            n
            for n in db["records"].get("negotiations", [])
            if n["id"] == agreement.get("negotiation_id") and n["tenant_id"] == tenant_id
        ),
        None,
    )
    if negotiation:
        negotiation["status"] = "broken"
