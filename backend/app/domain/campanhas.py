"""Campanhas: condições por credor, faixa de atraso e vigência que se sobrepõem à regra do credor."""

from datetime import date
from decimal import Decimal

from app.domain.comum import scoped


def mismatch(campaign: dict, creditor_id: str, due_date: date, today: date, calc_date: date) -> str:
    """Por que a campanha não vale para o título ('' = vale). A vigência é lida hoje; o atraso, na data do cálculo."""
    delay = max((calc_date - due_date).days, 0)
    if campaign["status"] != "active":
        return "Campanha inativa"
    if campaign["valid_from"] > today.isoformat():
        return "Vigência ainda não começou"
    if campaign["valid_to"] and campaign["valid_to"] < today.isoformat():
        return "Vigência encerrada"
    if campaign["creditor_id"] and campaign["creditor_id"] != creditor_id:
        return "Outro credor"
    if delay < campaign["delay_from"] or (campaign["delay_to"] is not None and delay > campaign["delay_to"]):
        return f"Atraso de {delay} dias fora da faixa"
    return ""


def ranked(campaigns: list[dict]) -> list[dict]:
    """Ordem de vitória: maior precedência; empate: a de credor específico; depois a mais recente."""
    newest_first = sorted(campaigns, key=lambda c: (c["created_at"], c["id"]), reverse=True)
    return sorted(newest_first, key=lambda c: (-c["precedence"], 0 if c["creditor_id"] else 1))


def applicable(db: dict, tenant_id: str, creditor_id: str, due_date: date, today: date, calc_date: date) -> list[dict]:
    return ranked([c for c in scoped(db, "campaigns", tenant_id)
                   if not mismatch(c, creditor_id, due_date, today, calc_date)])


def with_overrides(rules: dict, campaign: dict) -> dict:
    return {**rules, **{key: Decimal(value) for key, value in campaign["overrides"].items()}}


def explain(receivable_id: str, winner: dict, others: list[dict]) -> dict:
    """O que a proposta guarda: a versão aplicada, as condições daquele momento e por que ela venceu."""
    tied = [o for o in others if o["precedence"] == winner["precedence"]]
    if not others:
        why = "Única campanha aplicável"
    elif not tied:
        why = f"Maior precedência ({winner['precedence']})"
    else:
        why = "Empate de precedência, resolvido pela campanha de credor específico e, depois, pela mais recente"
    return {
        "receivable_id": receivable_id, "campaign_id": winner["id"], "name": winner["name"],
        "version": winner["version"], "precedence": winner["precedence"], "overrides": winner["overrides"],
        "why": why, "shadowed": [{"name": o["name"], "precedence": o["precedence"]} for o in others],
    }
