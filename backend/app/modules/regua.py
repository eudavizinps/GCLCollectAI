"""Prévia de regra de fila: lê com os filtros da pesquisa e não grava nada."""

from inspect import signature
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi.params import Query
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from app.core.seguranca import require
from app.core.storage import read
from app.modules.pesquisa_clientes import DO_NOT_CALL_TAG, PRIORITY_TAG, search_customers

router = APIRouter(tags=["rules"])
# shortcut: a prévia percorre a busca inteira, sem paginar no servidor; acima disso, refinar os filtros
MAX_AUDIENCE = 1000
FIXED = {"page", "size", "sort", "user"}
EXCLUSIONS = {
    "suspenso": "Cobrança suspensa",
    "finalizado": "Estágio finalizado",
    "nao_ligar": "Marcador não ligar",
    "sem_saldo": "Sem saldo em aberto",
    "sem_equipe": "Carteira sem equipe",
}


class RulePreviewInput(BaseModel):
    filters: dict[str, str] = Field(default_factory=dict, max_length=40)


def audience(filters: dict[str, str], user: dict) -> list[dict]:
    params = signature(search_customers).parameters
    # chamada direta: o padrão de cada filtro está no Query(...) da rota
    values = {name: getattr(p.default, "default", p.default) for name, p in params.items()}
    for key, raw in filters.items():
        if key in FIXED or key not in values:
            raise HTTPException(422, f"Filtro inválido: {key}")
        if raw.strip():
            try:
                kind = params[key].annotation
                if isinstance(params[key].default, Query):  # padrão e limites declarados na rota
                    kind = Annotated[kind, params[key].default]
                values[key] = TypeAdapter(kind).validate_python(raw.strip())
            except ValidationError:
                raise HTTPException(422, f"Valor inválido no filtro {key}")
    found, page = [], 1
    while True:
        result = search_customers(**{**values, "page": page, "size": 100, "sort": "name", "user": user})
        if result["total"] > MAX_AUDIENCE:
            raise HTTPException(422, f"Mais de {MAX_AUDIENCE} clientes: refine os filtros")
        found += result["items"]
        if len(found) >= result["total"]:
            return found
        page += 1


@router.post("/queue-rules/preview")
def preview_priority_rule(
    payload: RulePreviewInput, user: dict = Depends(require("admin", "supervisor"))
):
    db = read()
    customers = {c["id"]: c for c in db["records"].get("customers", []) if c["tenant_id"] == user["tenant_id"]}
    portfolios = {p["id"]: p for p in db["records"].get("portfolios", []) if p["tenant_id"] == user["tenant_id"]}
    excluded: dict[str, int] = {}
    included = []
    for row in audience(payload.filters, user):
        customer = customers[row["id"]]
        reason = (
            "suspenso" if row["stage"] == "suspenso"
            else "finalizado" if row["stage"] == "finalizado"
            else "nao_ligar" if DO_NOT_CALL_TAG in row["tags"]
            else "sem_saldo" if float(row["amount"]) <= 0
            else "sem_equipe" if not portfolios.get(customer.get("portfolio_id"), {}).get("team_id")
            else ""
        )
        if reason:
            excluded[reason] = excluded.get(reason, 0) + 1
        else:
            included.append(row)
    already = [row for row in included if PRIORITY_TAG in row["tags"]]
    return {
        "action": f"Marcar como {PRIORITY_TAG} na fila de cobrança",
        "criteria": {k: v for k, v in payload.filters.items() if v.strip()},
        "matched": len(included) + sum(excluded.values()),
        "included": len(included) - len(already),
        "already": len(already),
        "excluded": [{"reason": EXCLUSIONS[key], "count": count} for key, count in excluded.items()],
        "examples": [
            {"id": r["id"], "name": r["name"], "amount": r["amount"], "delay_days": r["delay_days"]}
            for r in included if PRIORITY_TAG not in r["tags"]
        ][:5],
        "notice": "Prévia: nada foi alterado. A fila só muda quando a regra for aplicada.",
    }
