"""Authoritative Decimal calculations shared by API and demo agents."""

from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP

from fastapi import HTTPException

from app.domain import campanhas
from app.domain.comum import get_scoped, now, scoped

CENT = Decimal("0.01")
ZERO = Decimal("0.00")
FINE_PCT = Decimal("2")  # multa única sobre o saldo vencido
MONTHLY_INTEREST_PCT = Decimal("1")  # juros de mora ao mês, pro rata dia
FEES_PCT = Decimal("10")  # honorários sobre saldo + multa + juros
INTERVAL_DAYS = {
    "semanal": 7, "quinzenal": 15, "mensal": 30, "bimestral": 60, "trimestral": 90,
    "quadrimestral": 120, "semestral": 180, "anual": 360,
}
# propostas nesses status seguram os títulos
OPEN_NEGOTIATION = ("draft", "pending_approval", "approved", "counter_offer", "accepted")
DEFAULT_REASONS = (
    "desemprego",
    "reducao_renda",
    "doenca",
    "esquecimento",
    "discordancia",
    "outro",
)
BREAK_REASONS = ("atraso_parcela", "desistencia", "renegociacao", "outro")
CALC_VERSION = 2  # 2: composição líquida por título gravada na proposta
APPROVAL_PCT = Decimal("20")  # desconto total acima disso vai para aprovação
COMPONENTS = {"principal": "principal", "fine": "multa", "interest": "juros", "fees": "honorários"}
# valem quando o credor não define a regra
DEFAULT_RULES = {
    "fine_pct": FINE_PCT,
    "interest_pct": MONTHLY_INTEREST_PCT,
    "fees_pct": FEES_PCT,
    "max_installments": Decimal("12"),
    "min_installment": Decimal("50"),
    "min_down_pct": Decimal("0"),
    **{f"max_discount_{c}": Decimal("30") for c in COMPONENTS},
}


def money(value) -> Decimal:
    try:
        result = Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)
    except Exception:
        raise HTTPException(422, "Valor monetário inválido")
    if not result.is_finite():
        raise HTTPException(422, "Valor monetário inválido")
    return result


def creditor_rules(creditor: dict) -> dict:
    """Regra do credor; campo vazio cai no padrão."""
    return {
        key: Decimal(str(creditor[key])) if creditor.get(key) not in (None, "") else default
        for key, default in DEFAULT_RULES.items()
    }


def title_creditors(db: dict, tenant_id: str, customer: dict, titles: list[dict]) -> list[dict]:
    """Regras do credor de cada título: pelo contrato e, sem ele, pela carteira."""
    contracts = {c["id"]: c for c in scoped(db, "contracts", tenant_id)}
    portfolios = {p["id"]: p for p in scoped(db, "portfolios", tenant_id)}
    creditors = {c["id"]: c for c in scoped(db, "creditors", tenant_id)}
    result = []
    for title in titles:
        creditor_id = contracts.get(title.get("contract_id"), {}).get("creditor_id")
        if not creditor_id:
            portfolio_id = title.get("portfolio_id") or customer.get("portfolio_id")
            creditor_id = portfolios.get(portfolio_id, {}).get("creditor_id")
        result.append(creditors.get(creditor_id, {}))
    return result


def title_policies(
    db: dict, tenant_id: str, customer: dict, titles: list[dict],
    today: date | None = None, calc_date: date | None = None,
) -> list[tuple[dict, dict | None]]:
    """Regra efetiva de cada título (credor + campanha vencedora) e a explicação da campanha, se houve."""
    today = today or date.today()
    calc_date = calc_date or today
    result = []
    for title, creditor in zip(titles, title_creditors(db, tenant_id, customer, titles)):
        rules = creditor_rules(creditor)
        found = campanhas.applicable(
            db, tenant_id, creditor.get("id", ""), date.fromisoformat(title["due_date"]), today, calc_date)
        if found:
            result.append((campanhas.with_overrides(rules, found[0]), campanhas.explain(title["id"], found[0], found[1:])))
        else:
            result.append((rules, None))
    return result


def title_rules(
    db: dict, tenant_id: str, customer: dict, titles: list[dict],
    today: date | None = None, calc_date: date | None = None,
) -> list[dict]:
    return [rules for rules, _ in title_policies(db, tenant_id, customer, titles, today, calc_date)]


def reserved_titles(db: dict, tenant_id: str) -> set[str]:
    return {title_id for n in scoped(db, "negotiations", tenant_id)
            if n["status"] in OPEN_NEGOTIATION for title_id in n["receivable_ids"]}


def unavailable_reason(title: dict, reserved: set[str]) -> str:
    if title.get("status") == "paid":
        return "Quitado"
    if title.get("status") == "disputed":
        return "Contestado"
    if money(title["balance"]) <= 0:
        return "Sem saldo em aberto"
    if title["id"] in reserved or title.get("status") == "in_agreement":
        return "Já possui negociação ativa"
    return ""


def strictest(rules: list[dict]) -> dict:
    """Vários credores na mesma proposta: vale o limite mais apertado."""
    limits = {
        key: min(r[key] for r in rules)
        for key in DEFAULT_RULES
        if key.startswith("max_")
    }
    limits["min_installment"] = max(r["min_installment"] for r in rules)
    limits["min_down_pct"] = max(r["min_down_pct"] for r in rules)
    return limits


def percent(value: Decimal, pct: Decimal) -> Decimal:
    return (value * pct / 100).quantize(CENT, rounding=ROUND_HALF_UP)


def spread(values: list[Decimal], pct: Decimal) -> list[Decimal]:
    """Percentual em cada título; os centavos que faltam para o total vão aos primeiros."""
    shares = [percent(value, pct) for value in values]
    rest = percent(sum(values, ZERO), pct) - sum(shares, ZERO)
    step = CENT.copy_sign(rest)
    for index, value in enumerate(values):
        if rest and value:
            shares[index] += step
            rest -= step
    return shares


def add_months(start: date, months: int) -> date:
    """Mesmo dia do mês; se o mês não tiver o dia, o último."""
    year, month = divmod(start.month - 1 + months, 12)
    year, month = start.year + year, month + 1
    return date(year, month, min(start.day, monthrange(year, month)[1]))


def charges(balance: Decimal, due_date: date, today: date, rules: dict = DEFAULT_RULES) -> dict:
    """Encargos de um título vencido; título em dia não tem encargos."""
    days = max((today - due_date).days, 0)
    if not days:
        return {"days_late": 0, "fine": ZERO, "interest": ZERO, "fees": ZERO}
    fine = percent(balance, rules["fine_pct"])
    interest = (balance * rules["interest_pct"] / 100 * days / 30).quantize(
        CENT, rounding=ROUND_HALF_UP
    )
    fees = percent(balance + fine + interest, rules["fees_pct"])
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
    component_discounts: dict | None = None,
    calc_date: date | None = None,
    reserved: set[str] | None = None,
) -> dict:
    customer = get_scoped(db, "customers", customer_id, tenant_id)
    if not receivable_ids or len(set(receivable_ids)) != len(receivable_ids):
        raise HTTPException(422, "Selecione títulos distintos")
    today = date.today()
    calc_date = calc_date or today
    if first_due < today:
        raise HTTPException(422, "Vencimento inicial no passado")
    if calc_date < today or calc_date > max(first_due, today):
        raise HTTPException(422, "A data do cálculo vai de hoje até o primeiro vencimento")
    component_discounts = {k: v for k, v in (component_discounts or {}).items() if v}
    if set(component_discounts) - set(COMPONENTS):
        raise HTTPException(422, "Componente de desconto inválido")
    if component_discounts and discount_pct:
        raise HTTPException(422, "Use o desconto geral ou o desconto por item, não os dois")
    if frequency not in INTERVAL_DAYS:
        raise HTTPException(422, "Periodicidade inválida")
    if default_reason and default_reason not in DEFAULT_REASONS:
        raise HTTPException(422, "Motivo de inadimplência inválido")
    titles = [
        get_scoped(db, "receivables", title_id, tenant_id)
        for title_id in receivable_ids
    ]
    titles.sort(key=lambda t: (t.get("due_date", ""), t["id"]))
    reservations = reserved or set()
    for title in titles:
        if title["customer_id"] != customer_id:
            raise HTTPException(422, "Título não elegível")
        reason = unavailable_reason(title, reservations)
        if reason:
            status = 409 if title["id"] in reservations else 422
            raise HTTPException(status, f"Título {title.get('number') or title['id']}: {reason}")
    policies = title_policies(db, tenant_id, customer, titles, today, calc_date)
    rules = [rule for rule, _ in policies]
    limits = strictest(rules)
    max_installments = int(limits["max_installments"])
    if not 1 <= installments <= max_installments:
        raise HTTPException(422, f"Parcelamento máximo: {max_installments}")
    pcts = {c: component_discounts.get(c, ZERO) if component_discounts else discount_pct for c in COMPONENTS}
    for component, pct in pcts.items():
        limit = limits[f"max_discount_{component}"]
        if pct < 0 or pct > limit:
            raise HTTPException(
                422, f"Desconto de {COMPONENTS[component]} permitido até {limit}%"
            )
    original = sum((money(t["balance"]) for t in titles), ZERO)
    per_title = [
        charges(money(t["balance"]), date.fromisoformat(t["due_date"]), calc_date, rule)
        for t, rule in zip(titles, rules)
    ]
    fine = sum((c["fine"] for c in per_title), ZERO)
    interest = sum((c["interest"] for c in per_title), ZERO)
    fees = sum((c["fees"] for c in per_title), ZERO)
    updated = original + fine + interest + fees
    if component_discounts:
        columns = {
            "principal": [money(t["balance"]) for t in titles],
            **{key: [c[key] for c in per_title] for key in ("fine", "interest", "fees")},
        }
        shares = [sum(row, ZERO) for row in zip(*(spread(columns[c], pcts[c]) for c in COMPONENTS))]
        discount = sum(shares, ZERO)
        requires_approval = discount > percent(updated, APPROVAL_PCT)
        discount_pct = (discount * 100 / updated).quantize(CENT, rounding=ROUND_HALF_UP)
    else:
        shares = spread(
            [money(t["balance"]) + c["fine"] + c["interest"] + c["fees"] for t, c in zip(titles, per_title)],
            discount_pct,
        )
        discount = sum(shares, ZERO)
        requires_approval = discount_pct > APPROVAL_PCT
    total = updated - discount
    down_payment = money(down_payment)
    if down_payment < 0 or down_payment > total:
        raise HTTPException(422, "Entrada inválida")
    min_down = percent(total, limits["min_down_pct"])
    if down_payment < min_down:
        raise HTTPException(422, f"Entrada mínima: R$ {min_down}".replace(".", ","))
    remaining = total - down_payment
    if remaining == 0:
        raise HTTPException(
            422, "A entrada não pode quitar integralmente uma proposta parcelada"
        )
    min_installment = money(limits["min_installment"])
    if remaining / installments < min_installment:
        raise HTTPException(422, f"Parcela mínima: R$ {min_installment}".replace(".", ","))
    # nenhuma parcela fica abaixo do piso: as primeiras recebem os centavos que sobram
    base = (remaining / installments).quantize(CENT, rounding=ROUND_DOWN)
    extra = int((remaining - base * installments) / CENT)
    amounts = [base + CENT] * extra + [base] * (installments - extra)
    interval = INTERVAL_DAYS[frequency]
    # mesmo dia do mês só quando todos os credores da proposta definem
    anniversary = interval % 30 == 0 and all(
        c.get("due_rule") == "mesmo_dia" for c in title_creditors(db, tenant_id, customer, titles)
    )

    def due_after(steps: int) -> date:
        return add_months(first_due, interval // 30 * steps) if anniversary else first_due + timedelta(days=interval * steps)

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
        due = due_after(index + (1 if down_payment else 0))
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
        "calc_date": calc_date.isoformat(),
        "titles": [
            {
                "receivable_id": t["id"],
                "number": t.get("number", ""),
                "balance": str(money(t["balance"])),
                "days_late": c["days_late"],
                "fine": str(c["fine"]),
                "interest": str(c["interest"]),
                "fees": str(c["fees"]),
                "updated": str(money(t["balance"]) + c["fine"] + c["interest"] + c["fees"]),
                "discount": str(share),
                "net": str(money(t["balance"]) + c["fine"] + c["interest"] + c["fees"] - share),
            }
            for t, c, share in zip(titles, per_title, shares)
        ],
        "calc_version": CALC_VERSION,
        "campaigns": [applied for _, applied in policies if applied],
        "rules": [{"receivable_id": t["id"], **{k: str(v) for k, v in rule.items()}} for t, rule in zip(titles, rules)],
        "limits": {k: str(v) for k, v in limits.items()},
        "due_rule": "mesmo_dia" if anniversary else "intervalo",
        "requires_approval": requires_approval,
        "policy": (
            f"Até {max_installments} parcelas, mínimo de R$ {min_installment}. Limites de desconto: "
            + ", ".join(f"{label} {limits[f'max_discount_{c}']}%" for c, label in COMPONENTS.items())
            + f". Desconto total acima de {APPROVAL_PCT}% requer aprovação."
        ),
    }


def set_status(negotiation: dict, status: str, by: str, note: str = "") -> None:
    negotiation["status"] = status
    negotiation.setdefault("history", []).append({
        "status": status, "at": now(), "by": by, "note": note,
        "total": negotiation.get("total"), "installments": negotiation.get("installments"),
    })


def break_agreement(
    db: dict, agreement: dict, tenant_id: str, reason: str, note: str, by: str = ""
) -> None:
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
        set_status(negotiation, "broken", by, note)
