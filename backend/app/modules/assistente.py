"""Assistente demonstrativo: lê só o que o usuário pode ver e tira valores do simulador oficial."""

from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException
from pydantic import BaseModel

from app.domain.comum import scoped
from app.domain.contacts import contacts_of, usable
from app.domain.financial import (
    charges,
    money,
    percent,
    reserved_titles,
    strictest,
    title_rules,
    unavailable_reason,
)
from app.domain.permissoes import visible_records
from app.modules.financeiro import SimulationInput, simulate_selection

DEFAULT_DISCOUNT = Decimal("10")


class Scenario(BaseModel):
    discount_pct: Decimal | None = None  # vazio: 10%, limitado pelo credor
    installments: int = 1
    down_payment: Decimal | None = None  # vazio: entrada mínima do credor


def brl(value) -> str:
    return "R$ " + f"{money(value):,.2f}".translate(str.maketrans(",.", ".,"))


def day(value: str) -> str:
    return date.fromisoformat(value).strftime("%d/%m/%Y")


def _titles(db: dict, user: dict, customer: dict, today: date) -> list[dict]:
    reserved = reserved_titles(db, user["tenant_id"])
    rows = []
    for t in visible_records(db, "receivables", user):
        if t["customer_id"] != customer["id"]:
            continue
        due = t.get("due_date", "")
        is_open = t.get("status") != "paid" and money(t["balance"]) > 0
        rows.append({
            "id": t["id"], "number": t.get("number", ""), "due_date": due,
            "balance": str(money(t["balance"])),
            "situation": "quitado" if not is_open else "contestado" if t.get("status") == "disputed"
            else "sem vencimento" if not due else "em atraso" if due < today.isoformat() else "a vencer",
            "days_late": max((today - date.fromisoformat(due)).days, 0) if is_open and due else 0,
            "unavailable": unavailable_reason(t, reserved),
        })
    return sorted(rows, key=lambda r: r["due_date"])


def debt_summary(db: dict, user: dict, customer: dict, today: date) -> dict:
    titles = _titles(db, user, customer, today)
    of = lambda situation: [t for t in titles if t["situation"] == situation]
    total = lambda rows: brl(sum((money(t["balance"]) for t in rows), Decimal("0")))
    overdue, upcoming = of("em atraso"), of("a vencer")
    occurrences = sum(o["customer_id"] == customer["id"] for o in scoped(db, "occurrences", user["tenant_id"]))
    kinds = {c["kind"] for c in contacts_of(customer) if usable(c)}
    missing = [f"{label} utilizável" for kind, label in (("email", "e-mail"), ("phone", "telefone")) if kind not in kinds]
    if of("sem vencimento"):
        missing.append("vencimento em título")
    return {
        "summary": (
            f"{customer['name']}, posição em {day(today.isoformat())}: {len(overdue)} título(s) em atraso "
            f"({total(overdue)}), {len(upcoming)} a vencer ({total(upcoming)}), {len(of('contestado'))} "
            f"contestado(s), {len(of('quitado'))} quitado(s) e {occurrences} ocorrência(s)."
        ),
        "reference_date": today.isoformat(),
        "titles": titles,
        "missing": missing,
        "recommendations": [
            "Confirmar dados de contato antes da abordagem",
            "Revisar títulos e histórico antes de propor condições",
            "Usar o simulador oficial para qualquer proposta",
        ],
    }


def propose(db: dict, user: dict, customer: dict, ids: list[str], requested: list[Scenario], today: date) -> dict:
    titles = _titles(db, user, customer, today)
    ids = ids or [t["id"] for t in titles if not t["unavailable"]]
    chosen = [t for t in visible_records(db, "receivables", user)
              if t["customer_id"] == customer["id"] and t["id"] in ids]
    if not chosen or len(chosen) != len(set(ids)):
        raise HTTPException(422, "Cliente sem título elegível para a seleção")
    rules = title_rules(db, user["tenant_id"], customer, chosen)
    limits = strictest(rules)
    updated = Decimal("0")
    for title, rule in zip(chosen, rules):
        balance = money(title["balance"])
        extra = charges(balance, date.fromisoformat(title["due_date"]), today, rule)
        updated += balance + extra["fine"] + extra["interest"] + extra["fees"]

    def run(scenario: Scenario) -> dict:
        discount = scenario.discount_pct
        if discount is None:
            discount = min(DEFAULT_DISCOUNT, *(v for k, v in limits.items() if k.startswith("max_discount_")))
        down = scenario.down_payment
        if down is None:
            down = percent(updated - percent(updated, discount), limits["min_down_pct"])
        return simulate_selection(db, user, SimulationInput(
            customer_id=customer["id"], receivable_ids=ids, discount_pct=discount, down_payment=down,
            installments=scenario.installments, first_due=today + timedelta(days=7)))

    if requested:
        proposals = [run(s) for s in requested]
    else:
        proposals = [run(Scenario())]
        for count in sorted({min(n, int(limits["max_installments"])) for n in (3, 2)} - {1}, reverse=True):
            try:
                proposals.append(run(Scenario(installments=count)))
                break
            except HTTPException as error:
                if "Parcela mínima" not in str(error.detail):
                    raise
    return {
        "summary": "Condições calculadas pelo serviço financeiro oficial. Nada foi gravado.",
        "reference_date": today.isoformat(),
        "proposals": proposals,
        "explanation": explain(proposals),
    }


def terms(proposal: dict) -> str:
    parts = [p for p in proposal["schedule"] if p["number"]]
    down = money(proposal["down_payment"])
    values = f"{len(parts)} parcela(s) de {brl(parts[0]['amount'])}"
    if parts[-1]["amount"] != parts[0]["amount"]:
        values = f"{len(parts)} parcela(s) de {brl(parts[-1]['amount'])} a {brl(parts[0]['amount'])}"
    if not down and len(parts) == 1:
        values = f"pagamento à vista de {brl(parts[0]['amount'])}"
    elif down:
        values = f"entrada de {brl(down)} e {values}"
    return f"{values}, primeiro vencimento em {day(proposal['schedule'][0]['due_date'])}"


def explain(proposals: list[dict]) -> list[str]:
    first = proposals[0]
    lines = [
        f"Valor atualizado dos títulos: {brl(first['updated'])} (saldo {brl(first['original'])}, multa "
        f"{brl(first['fine'])}, juros {brl(first['interest'])}, honorários {brl(first['fees'])})."
    ]
    lines += [
        f"Cenário {i}: total {brl(p['total'])}, desconto de {brl(p['discount'])}; {terms(p)}."
        + (" Requer aprovação." if p["requires_approval"] else "")
        for i, p in enumerate(proposals, 1)
    ]
    if len(proposals) == 2:
        delta = money(proposals[1]["total"]) - money(first["total"])
        lines.append(
            f"O cenário 2 custa {brl(abs(delta))} a {'mais' if delta > 0 else 'menos'}: saldo e encargos são "
            "os mesmos, a diferença vem só do desconto." if delta else
            "Os totais são iguais: com o mesmo desconto, parcelar não altera o valor; mudam parcelas e datas."
        )
    return lines


def draft(db: dict, user: dict, customer: dict, kind: str, ids: list[str], requested: list[Scenario],
          today: date) -> dict:
    result = {}
    if kind == "proposta":
        offer = propose(db, user, customer, ids, requested, today)
        proposal = offer["proposals"][0 if requested else -1]
        numbers = ", ".join(t["number"] for t in proposal["titles"])
        body = (
            f"Sobre o(s) título(s) {numbers}, podemos oferecer o total de {brl(proposal['total'])}: "
            f"{terms(proposal)}. Valores calculados em {day(proposal['calc_date'])}"
            + (", sujeitos à aprovação." if proposal["requires_approval"] else ".")
        )
        result["proposals"] = [proposal]
    elif kind in ("lembrete", "vencimento"):
        wanted = "em atraso" if kind == "lembrete" else "a vencer"
        rows = [t for t in _titles(db, user, customer, today) if t["situation"] == wanted and (not ids or t["id"] in ids)]
        if not rows:
            raise HTTPException(422, f"Cliente sem título {wanted}")
        listed = "; ".join(f"{t['number']}, vencimento {day(t['due_date'])}" for t in rows)
        body = (
            f"Lembramos que consta(m) em aberto: {listed}. Se o pagamento já foi feito, envie o comprovante."
            if kind == "lembrete" else
            f"Este é um aviso de vencimento próximo: {listed}."
        )
    else:
        body = {
            "primeiro_contato": "Entramos em contato para conversar sobre uma pendência registrada em nossa carteira. "
                                "Se desejar, podemos apresentar as informações e alternativas disponíveis.",
            "confirmacao": "Gostaríamos de confirmar com você o que foi conversado no último atendimento.",
            "retorno": "Estamos retornando o contato sobre a pendência registrada em nossa carteira.",
        }[kind]
    return {
        **result,
        "message": f"Olá, {customer['name']}. {body} Responda por este canal no melhor horário para você. "
                   "Atenciosamente, equipe de atendimento.",
        "notice": "Rascunho demonstrativo. Revise antes de usar; nenhuma mensagem foi enviada.",
    }
