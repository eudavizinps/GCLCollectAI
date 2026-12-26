"""Regra de fila: a prévia só lê; salvar, executar e pausar gravam com versão, histórico e auditoria."""

from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from inspect import signature
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.params import Query
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from app.core.seguranca import require
from app.core.storage import change, read
from app.domain.comum import audit, get_scoped, is_suspended, new_id, now, scoped
from app.domain.promessas import BR_TZ
from app.modules.cadastros import MAX_TAGS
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


HOUR = "^(|([01][0-9]|2[0-3]):[0-5][0-9])$"
MAX_RUNS = 20


class RulePreviewInput(BaseModel):
    filters: dict[str, str] = Field(default_factory=dict, max_length=40)


class RuleInput(RulePreviewInput):
    name: str = Field(min_length=1, max_length=80)
    window_start: str = Field("", pattern=HOUR)  # horário de Brasília; vazio = qualquer hora
    window_end: str = Field("", pattern=HOUR)
    responsible_id: str = ""


class RulePatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    filters: dict[str, str] | None = Field(None, max_length=40)
    window_start: str | None = Field(None, pattern=HOUR)
    window_end: str | None = Field(None, pattern=HOUR)
    responsible_id: str | None = None


class RuleStatus(BaseModel):
    status: Literal["active", "paused"]


def local_now() -> datetime:
    return datetime.now(BR_TZ)


def exclusion_checker(db: dict, tenant_id: str):
    """Motivo pelo qual o cliente não entra na regra agora ('' = pode entrar), lido do `db` recebido."""
    teams = {p["id"]: p.get("team_id") for p in scoped(db, "portfolios", tenant_id)}
    balance: dict[str, Decimal] = defaultdict(Decimal)
    for title in scoped(db, "receivables", tenant_id):
        value = Decimal(str(title.get("balance", "0")))
        if value > 0:
            balance[title.get("customer_id")] += value
    today = local_now().date().isoformat()

    def reason(customer: dict) -> str:
        return (
            "suspenso" if is_suspended(customer, today)
            else "finalizado" if customer.get("stage") == "finalizado"
            else "nao_ligar" if DO_NOT_CALL_TAG in customer.get("tags", [])
            else "sem_saldo" if balance[customer["id"]] <= 0
            else "sem_equipe" if not teams.get(customer.get("portfolio_id"))
            else ""
        )

    return reason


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
    customers = {c["id"]: c for c in scoped(db, "customers", user["tenant_id"])}
    check = exclusion_checker(db, user["tenant_id"])
    excluded: dict[str, int] = {}
    included = []
    for row in audience(payload.filters, user):
        reason = check(customers[row["id"]])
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


def _window(start: str, end: str) -> None:
    if bool(start) != bool(end) or (start and start >= end):
        raise HTTPException(422, "Janela inválida: informe início e fim, com o início antes do fim")


def _responsible(db: dict, user: dict, responsible_id: str) -> dict:
    target = next((u for u in db["users"] if u["id"] == (responsible_id or user["id"])), None)
    if not target or target["tenant_id"] != user["tenant_id"] or target["role"] not in ("admin", "supervisor") \
            or not target.get("active", True):
        raise HTTPException(422, "Responsável deve ser administrador ou supervisor ativo da empresa")
    return target


def _summary(db: dict, rule: dict) -> dict:
    runs = sorted((r for r in scoped(db, "queue_rule_runs", rule["tenant_id"]) if r["rule_id"] == rule["id"]),
                  key=lambda r: r["at"])
    last = runs[-1] if runs else None
    return {**rule, "last_run": {k: v for k, v in last.items() if k != "items"} if last else None}


@router.get("/queue-rules")
def list_rules(user: dict = Depends(require("admin", "supervisor"))):
    db = read()
    rules = sorted(scoped(db, "queue_rules", user["tenant_id"]), key=lambda r: r["created_at"])
    return {
        "rules": [_summary(db, r) for r in rules],
        "responsibles": [{"id": u["id"], "name": u["name"]} for u in db["users"]
                         if u["tenant_id"] == user["tenant_id"] and u["role"] in ("admin", "supervisor")
                         and u.get("active", True)],
    }


@router.post("/queue-rules")
def create_rule(payload: RuleInput, user: dict = Depends(require("admin", "supervisor"))):
    _window(payload.window_start, payload.window_end)
    audience(payload.filters, user)  # recusa filtro inválido ou público grande demais já ao salvar

    def operation(db):
        owner = _responsible(db, user, payload.responsible_id)
        rule = {
            "id": new_id(), "tenant_id": user["tenant_id"], "name": payload.name.strip(),
            "filters": {k: v.strip() for k, v in payload.filters.items() if v.strip()},
            "window_start": payload.window_start, "window_end": payload.window_end,
            "responsible_id": owner["id"], "responsible_name": owner["name"],
            "version": 1, "status": "active", "created_at": now(), "created_by": user["name"],
        }
        db["records"].setdefault("queue_rules", []).append(rule)
        audit(db, user, "rule_create", "queue_rules", rule["id"], rule["name"])
        return rule

    return change(operation)


@router.patch("/queue-rules/{rule_id}")
def update_rule(rule_id: str, payload: RulePatch, user: dict = Depends(require("admin", "supervisor"))):
    if payload.filters is not None:
        audience(payload.filters, user)

    def operation(db):
        rule = get_scoped(db, "queue_rules", rule_id, user["tenant_id"])
        start = rule["window_start"] if payload.window_start is None else payload.window_start
        end = rule["window_end"] if payload.window_end is None else payload.window_end
        _window(start, end)
        owner = _responsible(db, user, payload.responsible_id or rule["responsible_id"])
        filters = rule["filters"] if payload.filters is None else {
            k: v.strip() for k, v in payload.filters.items() if v.strip()}
        # nome não muda o que a regra faz; o resto gera uma versão nova
        if (filters, start, end, owner["id"]) != (
                rule["filters"], rule["window_start"], rule["window_end"], rule["responsible_id"]):
            rule["version"] += 1
        rule.update(
            name=(payload.name or rule["name"]).strip(), filters=filters, window_start=start,
            window_end=end, responsible_id=owner["id"], responsible_name=owner["name"], updated_at=now(),
        )
        audit(db, user, "rule_update", "queue_rules", rule_id, f"v{rule['version']}")
        return rule

    return change(operation)


@router.post("/queue-rules/{rule_id}/status")
def set_rule_status(rule_id: str, payload: RuleStatus, user: dict = Depends(require("admin", "supervisor"))):
    def operation(db):
        rule = get_scoped(db, "queue_rules", rule_id, user["tenant_id"])
        rule["status"] = payload.status
        rule["updated_at"] = now()
        audit(db, user, "rule_" + payload.status, "queue_rules", rule_id, rule["name"])
        return rule

    return change(operation)


def _check_runnable(rule: dict) -> None:
    if rule["status"] != "active":
        raise HTTPException(409, "Regra pausada: retome para executar")
    start, end = rule["window_start"], rule["window_end"]
    if start and not start <= local_now().strftime("%H:%M") <= end:
        raise HTTPException(409, f"Fora da janela de execução ({start} às {end})")


@router.post("/queue-rules/{rule_id}/run")
def run_rule(rule_id: str, user: dict = Depends(require("admin", "supervisor"))):
    """Execução manual (não há agendador). Reavalia o público e cada cliente no momento da gravação."""
    rule = get_scoped(read(), "queue_rules", rule_id, user["tenant_id"])
    _check_runnable(rule)
    rows = audience(rule["filters"], user)

    def operation(db):
        current = get_scoped(db, "queue_rules", rule_id, user["tenant_id"])
        _check_runnable(current)
        check = exclusion_checker(db, user["tenant_id"])
        customers = {c["id"]: c for c in scoped(db, "customers", user["tenant_id"])}
        period = local_now().date().isoformat()  # shortcut: período = dia; ampliar se houver regra semanal
        applied_before = {
            i["customer_id"] for r in scoped(db, "queue_rule_runs", user["tenant_id"])
            if r["rule_id"] == rule_id and r["period"] == period for i in r["items"] if i["outcome"] == "applied"
        }
        items = []
        for row in rows:
            customer = customers.get(row["id"])
            tags = customer.get("tags", []) if customer else []
            if not customer:
                outcome, detail = "failed", "Cliente não encontrado"
            elif reason := check(customer):
                outcome, detail = "excluded", EXCLUSIONS[reason]
            elif row["id"] in applied_before:
                outcome, detail = "repeated", "Já aplicada neste período"
            elif PRIORITY_TAG in tags:
                outcome, detail = "already", "Já era prioridade"
            elif len(tags) >= MAX_TAGS:
                outcome, detail = "failed", "Limite de marcadores do cliente"
            else:
                customer["tags"] = [*tags, PRIORITY_TAG]
                customer["updated_at"] = now()
                audit(db, user, "rule_priority", "customers", customer["id"], f"{current['name']} v{current['version']}")
                outcome, detail = "applied", ""
            items.append({"customer_id": row["id"], "name": row["name"], "outcome": outcome, "detail": detail})
        run = {
            "id": new_id(), "tenant_id": user["tenant_id"], "rule_id": rule_id, "rule_name": current["name"],
            "rule_version": current["version"], "filters": current["filters"], "period": period,
            "at": now(), "by": user["name"], "items": items,
            "counts": {o: sum(i["outcome"] == o for i in items)
                       for o in ("applied", "already", "repeated", "excluded", "failed")},
        }
        db["records"].setdefault("queue_rule_runs", []).append(run)
        audit(db, user, "rule_run", "queue_rules", rule_id, f"v{current['version']} {run['counts']}")
        return run

    return change(operation)


@router.get("/queue-rules/{rule_id}/runs")
def rule_runs(rule_id: str, user: dict = Depends(require("admin", "supervisor"))):
    db = read()
    get_scoped(db, "queue_rules", rule_id, user["tenant_id"])
    runs = sorted((r for r in scoped(db, "queue_rule_runs", user["tenant_id"]) if r["rule_id"] == rule_id),
                  key=lambda r: r["at"], reverse=True)[:MAX_RUNS]
    return [{**{k: v for k, v in r.items() if k != "items"},
             "problems": [i for i in r["items"] if i["outcome"] in ("failed", "excluded", "repeated")]}
            for r in runs]
