"""Tenant-scoped operational records; financial transitions live in financeiro.py."""

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.seguranca import current_user, require
from app.core.storage import change, read
from app.domain.comum import (
    audit,
    get_scoped,
    is_suspended,
    new_id,
    notify,
    now,
    scoped,
)
from app.domain.contacts import (
    apply_primary,
    check_call_phone,
    contacts_of,
    normalize_contacts,
    normalize_references,
    sync_legacy,
)
from app.domain.permissoes import (
    ACTIVE_ROLES,
    operator_portfolio_ids,
    operator_team_id,
    require_customer_access,
    require_record_access,
    visible_records,
)

router = APIRouter(tags=["records"])
MAX_CALL_SECONDS = 4 * 3600
STAGES = ("novo", "andamento", "suspenso", "finalizado")
QUALIFICATIONS = (
    "bom_pagador",
    "negociador",
    "sem_capacidade",
    "contestador",
    "nao_localizado",
)
MAX_TAGS = 10
MAX_BATCH = 200
OPERATOR_CUSTOMER_FIELDS = {
    "phone", "email", "contacts", "references", "stage", "qualification", "tags",
}
MAX_TAG_LENGTH = 30
CALL_ORIGINS = ("fila", "pesquisa", "agendamento")
CALL_DIRECTIONS = ("ativo", "receptivo")
# campo do credor: (mínimo, máximo); vazio usa o padrão do sistema
CREDITOR_LIMITS = {
    "fine_pct": (0, 100),
    "interest_pct": (0, 100),
    "fees_pct": (0, 100),
    "max_discount_principal": (0, 100),
    "max_discount_fine": (0, 100),
    "max_discount_interest": (0, 100),
    "max_discount_fees": (0, 100),
    "min_down_pct": (0, 100),
    "max_installments": (1, 60),
    "min_installment": (0, 1_000_000),
}

SPECS = {
    "creditors": (
        "name",
        "document",
        "email",
        "phone",
        "status",
        "fine_pct",
        "interest_pct",
        "fees_pct",
        "max_discount_principal",
        "max_discount_fine",
        "max_discount_interest",
        "max_discount_fees",
        "min_down_pct",
        "max_installments",
        "min_installment",
        "payment_instructions",
        "due_rule",
    ),
    "portfolios": (
        "name",
        "code",
        "creditor_id",
        "description",
        "responsible",
        "team_id",
        "status",
    ),
    "customers": (
        "name",
        "kind",
        "document",
        "email",
        "phone",
        "address",
        "zip_code",
        "city",
        "state",
        "notes",
        "portfolio_id",
        "status",
        "stage",
        "qualification",
        "tags",
        "contacts",
        "references",
    ),
    "contracts": (
        "number",
        "customer_id",
        "creditor_id",
        "portfolio_id",
        "amount",
        "date",
        "description",
        "status",
    ),
    "receivables": (
        "customer_id",
        "contract_id",
        "portfolio_id",
        "number",
        "principal",
        "interest",
        "fee",
        "discount",
        "due_date",
        "status",
    ),
    "occurrences": (
        "customer_id",
        "type",
        "channel",
        "description",
        "result",
        "next_action",
        "at",
        "duration_seconds",
        "promise_date",
        "promise_amount",
        "callback_at",
        "origin",
        "direction",
        "receivable_ids",
        "contact_phone",
    ),
    "teams": ("name", "supervisor_id", "portfolio_ids", "status"),
}
REQUIRED = {
    "creditors": ("name",),
    "portfolios": ("name", "creditor_id"),
    "customers": ("name", "document"),
    "contracts": ("number", "customer_id", "amount"),
    "receivables": ("customer_id", "number", "principal", "due_date"),
    "occurrences": ("customer_id", "type", "description"),
    "teams": ("name",),
}
REFERENCES = {
    "portfolios": {"creditor_id": "creditors"},
    "customers": {"portfolio_id": "portfolios"},
    "contracts": {
        "customer_id": "customers",
        "creditor_id": "creditors",
        "portfolio_id": "portfolios",
    },
    "receivables": {
        "customer_id": "customers",
        "contract_id": "contracts",
        "portfolio_id": "portfolios",
    },
    "occurrences": {"customer_id": "customers"},
}


class RecordInput(BaseModel):
    data: dict[str, Any] = Field(default_factory=dict)


def _validate(
    db: dict, resource: str, data: dict, tenant_id: str, partial: bool = False
) -> dict:
    if resource not in SPECS:
        raise HTTPException(404, "Módulo não encontrado")
    unknown = set(data) - set(SPECS[resource])
    if unknown:
        raise HTTPException(422, f"Campos desconhecidos: {', '.join(sorted(unknown))}")
    for key in (() if partial else REQUIRED[resource]):
        if not str(data.get(key, "")).strip():
            raise HTTPException(422, f"Campo obrigatório: {key}")
    for field, target in REFERENCES.get(resource, {}).items():
        if data.get(field):
            get_scoped(db, target, str(data[field]), tenant_id)
    if resource == "portfolios" and data.get("team_id"):
        get_scoped(db, "teams", str(data["team_id"]), tenant_id)
    if resource == "teams" and data.get("supervisor_id"):
        supervisor = next(
            (
                u
                for u in db["users"]
                if u["id"] == data["supervisor_id"]
                and u["tenant_id"] == tenant_id
                and u["role"] in ACTIVE_ROLES
                and u["role"] != "operator"
                and u.get("active", True)
            ),
            None,
        )
        if not supervisor:
            raise HTTPException(422, "Supervisor inválido para esta empresa")
    if resource == "receivables":
        for key in ("principal", "interest", "fee", "discount"):
            if key in data:
                try:
                    amount = Decimal(str(data[key]))
                except InvalidOperation:
                    raise HTTPException(422, f"Valor inválido: {key}")
                if not amount.is_finite() or amount < 0:
                    raise HTTPException(422, f"Valor inválido: {key}")
                data[key] = str(amount.quantize(Decimal("0.01")))
    if resource == "contracts" and "amount" in data:
        try:
            amount = Decimal(str(data["amount"]))
        except InvalidOperation:
            raise HTTPException(422, "Valor inválido")
        if not amount.is_finite() or amount < 0:
            raise HTTPException(422, "Valor inválido")
        data["amount"] = str(amount.quantize(Decimal("0.01")))
    if resource == "customers" and "document" in data:
        digits = "".join(c for c in str(data["document"]) if c.isdigit())
        if len(digits) not in (11, 14):
            raise HTTPException(422, "Documento deve ter 11 ou 14 dígitos")
        data["document"] = digits
    if resource == "occurrences" and "duration_seconds" in data:
        try:
            seconds = int(data["duration_seconds"])
        except (TypeError, ValueError):
            raise HTTPException(422, "Duração inválida")
        if not 0 <= seconds <= MAX_CALL_SECONDS:
            raise HTTPException(422, "Duração inválida")
        data["duration_seconds"] = seconds
    if resource == "occurrences":
        if "receivable_ids" in data:
            ids = data["receivable_ids"]
            if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
                raise HTTPException(422, "Títulos inválidos")
            for title_id in ids:
                title = get_scoped(db, "receivables", title_id, tenant_id)
                if title.get("customer_id") != data.get("customer_id"):
                    raise HTTPException(422, "Título de outro cliente")
        if data.get("origin") and data["origin"] not in CALL_ORIGINS:
            raise HTTPException(422, "Origem inválida")
        if data.get("direction") and data["direction"] not in CALL_DIRECTIONS:
            raise HTTPException(422, "Sentido da ligação inválido")
        if data.get("contact_phone"):
            customer = get_scoped(db, "customers", str(data.get("customer_id")), tenant_id)
            check_call_phone(customer, data["contact_phone"], data.get("direction"))
        _validate_schedule(data)
    if resource == "customers":
        _validate_classification(data)
    if resource == "creditors":
        _validate_creditor_rules(data)
    return data


def _validate_creditor_rules(data: dict) -> None:
    for key, (low, high) in CREDITOR_LIMITS.items():
        if data.get(key) in (None, ""):
            continue
        try:
            value = Decimal(str(data[key]))
        except InvalidOperation:
            raise HTTPException(422, f"Valor inválido: {key}")
        if not value.is_finite() or not low <= value <= high:
            raise HTTPException(422, f"{key} deve ficar entre {low} e {high}")
        if key == "max_installments" and value != int(value):
            raise HTTPException(422, "Máximo de parcelas deve ser inteiro")
        data[key] = str(value)
    if data.get("due_rule") not in (None, "", "mesmo_dia"):
        raise HTTPException(422, "Regra de vencimento inválida")
    if len(str(data.get("payment_instructions", ""))) > 500:
        raise HTTPException(422, "Instruções de pagamento com mais de 500 caracteres")


def _validate_classification(data: dict) -> None:
    """Vazio em stage/qualification volta ao automático/sem qualificação."""
    if data.get("stage") and data["stage"] not in STAGES:
        raise HTTPException(422, "Estágio inválido")
    if data.get("qualification") and data["qualification"] not in QUALIFICATIONS:
        raise HTTPException(422, "Qualificação inválida")
    if "tags" not in data:
        return
    if not isinstance(data["tags"], list) or not all(isinstance(t, str) for t in data["tags"]):
        raise HTTPException(422, "Marcadores devem ser uma lista de textos")
    tags: list[str] = []
    for raw in data["tags"]:
        tag = " ".join(raw.split()).casefold()
        if not tag or tag in tags:
            continue
        if len(tag) > MAX_TAG_LENGTH:
            raise HTTPException(422, f"Marcador com mais de {MAX_TAG_LENGTH} caracteres")
        tags.append(tag)
    if len(tags) > MAX_TAGS:
        raise HTTPException(422, f"Máximo de {MAX_TAGS} marcadores")
    data["tags"] = tags


def _validate_schedule(data: dict) -> None:
    """Promessa exige data e valor; retorno exige data/hora."""
    if data.get("type") == "promessa":
        for key in ("promise_date", "promise_amount"):
            if not str(data.get(key, "")).strip():
                raise HTTPException(422, f"Campo obrigatório: {key}")
    if data.get("type") == "retorno" and not str(data.get("callback_at", "")).strip():
        raise HTTPException(422, "Campo obrigatório: callback_at")
    if data.get("promise_date"):
        try:
            date.fromisoformat(str(data["promise_date"]))
        except ValueError:
            raise HTTPException(422, "Data da promessa inválida")
    if data.get("promise_amount"):
        try:
            amount = Decimal(str(data["promise_amount"]))
        except InvalidOperation:
            raise HTTPException(422, "Valor da promessa inválido")
        if not amount.is_finite() or amount <= 0:
            raise HTTPException(422, "Valor da promessa inválido")
        data["promise_amount"] = str(amount.quantize(Decimal("0.01")))
    if data.get("callback_at"):
        try:
            datetime.fromisoformat(str(data["callback_at"]))
        except ValueError:
            raise HTTPException(422, "Data do retorno inválida")


@router.get("/{resource}")
def list_records(
    resource: str,
    q: str = "",
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
    user: dict = Depends(current_user),
):
    if resource not in SPECS and resource not in (
        "agreements",
        "payments",
        "negotiations",
        "audit",
        "notifications",
        "ai_executions",
    ):
        raise HTTPException(404, "Módulo não encontrado")
    if resource == "audit" and user["role"] not in (
        "superadmin",
        "admin",
        "supervisor",
    ):
        raise HTTPException(403, "Permissão insuficiente")
    items = visible_records(read(), resource, user)
    if q:
        items = [
            item
            for item in items
            if q.casefold()
            in " ".join(
                str(v) for v in item.values() if isinstance(v, (str, int))
            ).casefold()
        ]
    items.sort(
        key=lambda item: item.get("created_at", item.get("at", "")), reverse=True
    )
    return {
        "items": items[(page - 1) * size : page * size],
        "total": len(items),
        "page": page,
        "size": size,
    }


@router.get("/{resource}/{item_id}")
def detail(resource: str, item_id: str, user: dict = Depends(current_user)):
    if resource not in SPECS and resource not in (
        "agreements",
        "payments",
        "negotiations",
        "audit",
    ):
        raise HTTPException(404, "Módulo não encontrado")
    if resource == "audit" and user["role"] not in (
        "superadmin",
        "admin",
        "supervisor",
    ):
        raise HTTPException(403, "Permissão insuficiente")
    db = read()
    item = require_record_access(db, resource, item_id, user)
    if resource == "customers":
        return {
            **item,
            "can_manage": user["role"] != "operator"
            or item.get("portfolio_id") in operator_portfolio_ids(db, user),
        }
    return item


@router.post("/{resource}")
def create(
    resource: str,
    payload: RecordInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    if user["role"] == "operator" and resource != "occurrences":
        raise HTTPException(403, "Permissão insuficiente")

    def operation(db):
        fields = _validate(db, resource, payload.data.copy(), user["tenant_id"])
        if resource == "occurrences":
            require_customer_access(db, user, fields["customer_id"])
        item = {
            "id": new_id(),
            "tenant_id": user["tenant_id"],
            **fields,
            "status": fields.get("status", "active"),
            "created_at": now(),
            "updated_at": now(),
        }
        if resource == "customers":
            if "contacts" in item:
                item["contacts"] = normalize_contacts(item["contacts"], [])
                apply_primary(item)
            if "references" in item:
                item["references"] = normalize_references(item["references"], [])
        if resource == "receivables":
            item["balance"] = str(
                sum(
                    (
                        Decimal(item.get(k, "0")) * sign
                        for k, sign in (
                            ("principal", 1),
                            ("interest", 1),
                            ("fee", 1),
                            ("discount", -1),
                        )
                    ),
                    Decimal("0"),
                ).quantize(Decimal("0.01"))
            )
            if Decimal(item["balance"]) < 0:
                raise HTTPException(422, "Desconto excede o total")
        if resource == "occurrences":
            item["operator_id"] = user["id"]
            item["at"] = fields.get("at") or now()
            if item["type"] == "alega_pagamento":
                item["claim_status"] = "a_confirmar"
                customer = get_scoped(db, "customers", item["customer_id"], user["tenant_id"])
                notify(
                    db,
                    user["tenant_id"],
                    f"Cliente alega pagamento: {customer.get('name', '')}",
                    f"/app/clientes/{customer['id']}",
                )
        db["records"].setdefault(resource, []).append(item)
        audit(db, user, "create", resource, item["id"])
        return item

    return change(operation)


@router.patch("/{resource}/{item_id}")
def update(
    resource: str,
    item_id: str,
    payload: RecordInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    if user["role"] == "operator":
        if resource != "customers" or not set(payload.data).issubset(OPERATOR_CUSTOMER_FIELDS):
            raise HTTPException(
                403, "Operador pode atualizar apenas contato, estágio, qualificação e marcadores"
            )
    if resource in ("receivables", "occurrences"):
        raise HTTPException(403, "Histórico financeiro e ocorrências são imutáveis")

    def operation(db):
        item = get_scoped(db, resource, item_id, user["tenant_id"])
        if user["role"] == "operator":
            require_customer_access(db, user, item_id)
        fields = _validate(
            db, resource, payload.data.copy(), user["tenant_id"], partial=True
        )
        if resource == "customers":
            # a lista chega inteira: a última gravação vence
            if "contacts" in fields:
                fields["contacts"] = normalize_contacts(
                    fields["contacts"], contacts_of(item), user["role"] == "operator"
                )
            if "references" in fields:
                fields["references"] = normalize_references(
                    fields["references"], item.get("references", [])
                )
        item.update(fields)
        if resource == "customers" and "contacts" in item:
            if "contacts" in fields:
                apply_primary(item)
            else:
                sync_legacy(item, fields)
        item["updated_at"] = now()
        audit(db, user, "update", resource, item_id)
        return item

    return change(operation)


class TransferInput(BaseModel):
    operator_id: str


@router.post("/customers/{item_id}/transfer")
def transfer_customer(
    item_id: str,
    payload: TransferInput,
    user: dict = Depends(require("admin", "supervisor", "operator")),
):
    def operation(db):
        customer = require_customer_access(db, user, item_id)
        _assign_operator(db, user, customer, payload.operator_id, "transfer")
        return customer

    return change(operation)


def _assign_operator(db: dict, user: dict, customer: dict, operator_id: str, action: str) -> None:
    """Operador de destino precisa pertencer à equipe da carteira do cliente."""
    if not customer.get("portfolio_id"):
        raise HTTPException(422, f"Cliente sem carteira vinculada: {customer.get('name', '')}")
    portfolio = get_scoped(db, "portfolios", customer["portfolio_id"], user["tenant_id"])
    target = next(
        (
            item
            for item in db["users"]
            if item["id"] == operator_id
            and item["tenant_id"] == user["tenant_id"]
            and item["role"] == "operator"
            and item.get("active", True)
        ),
        None,
    )
    if (
        not portfolio.get("team_id")
        or not target
        or operator_team_id(db, target) != portfolio["team_id"]
    ):
        raise HTTPException(
            422, f"Operador não autorizado para a carteira de {customer.get('name', '')}"
        )
    previous = customer.get("operator_id")
    customer["operator_id"] = target["id"]
    customer["updated_at"] = now()
    audit(db, user, action, "customers", customer["id"], f"{previous or '-'} -> {target['id']}")


class BatchInput(BaseModel):
    customer_ids: list[str] = Field(min_length=1, max_length=MAX_BATCH)
    action: Literal["stage", "qualification", "add_tag", "remove_tag", "transfer"]
    value: str = ""


@router.post("/customers/batch")
def batch_customers(payload: BatchInput, user: dict = Depends(require("admin", "supervisor"))):
    """Tudo ou nada: um cliente inválido cancela o lote inteiro."""
    if len(set(payload.customer_ids)) != len(payload.customer_ids):
        raise HTTPException(422, "Clientes repetidos no lote")
    tag = ""
    if payload.action in ("add_tag", "remove_tag"):
        normalized = {"tags": [payload.value]}
        _validate_classification(normalized)
        if not normalized["tags"]:
            raise HTTPException(422, "Informe o marcador")
        tag = normalized["tags"][0]

    def operation(db):
        customers = [
            get_scoped(db, "customers", cid, user["tenant_id"]) for cid in payload.customer_ids
        ]
        for customer in customers:
            if payload.action == "transfer":
                _assign_operator(db, user, customer, payload.value, "batch_transfer")
                continue
            if payload.action in ("stage", "qualification"):
                fields = {payload.action: payload.value}
                _validate_classification(fields)
            else:
                tags = [t for t in customer.get("tags", []) if t != tag]
                fields = {"tags": tags + [tag] if payload.action == "add_tag" else tags}
                _validate_classification(fields)
            customer.update(fields)
            customer["updated_at"] = now()
            audit(db, user, f"batch_{payload.action}", "customers", customer["id"], payload.value)
        return {"updated": len(customers)}

    return change(operation)


SUSPENSION_REASONS = (
    "acao_judicial", "nao_localizado", "juridico", "em_pesquisa", "entrega_amigavel",
    "sem_interesse", "solicitado_credor", "suspeita_fraude", "outro",
)


class SuspendInput(BaseModel):
    reason: str
    until: date | None = None
    note: str = Field("", max_length=500)


@router.post("/customers/{item_id}/suspend")
def suspend_customer(
    item_id: str, payload: SuspendInput, user: dict = Depends(require("admin", "supervisor"))
):
    if payload.reason not in SUSPENSION_REASONS:
        raise HTTPException(422, "Motivo de suspensão inválido")
    if payload.until and payload.until < date.today():
        raise HTTPException(422, "O prazo não pode estar no passado")

    def operation(db):
        customer = get_scoped(db, "customers", item_id, user["tenant_id"])
        customer["suspension"] = {
            "reason": payload.reason,
            "until": payload.until.isoformat() if payload.until else "",
            "note": payload.note.strip(),
            "at": now(),
            "by": user["name"],
        }
        customer["updated_at"] = now()
        audit(db, user, "suspend", "customers", item_id, payload.reason)
        return customer

    return change(operation)


@router.post("/customers/{item_id}/reactivate")
def reactivate_customer(item_id: str, user: dict = Depends(require("admin", "supervisor"))):
    def operation(db):
        customer = get_scoped(db, "customers", item_id, user["tenant_id"])
        if not customer.pop("suspension", None) and customer.get("stage") != "suspenso":
            raise HTTPException(409, "Cliente não está suspenso")
        if customer.get("stage") == "suspenso":
            customer["stage"] = ""
        customer["updated_at"] = now()
        audit(db, user, "reactivate", "customers", item_id)
        return customer

    return change(operation)


class DistributeInput(BaseModel):
    portfolio_id: str
    operator_ids: list[str] = Field(min_length=1, max_length=50)
    only_unassigned: bool = False
    prioritize: bool = False
    apply: bool = False


def _distribution(db: dict, tenant_id: str, payload: DistributeInput) -> tuple[list, list]:
    """Maiores saldos primeiro, sempre para quem tem menos clientes (empate: menor valor)."""
    balances: dict[str, Decimal] = {}
    for title in scoped(db, "receivables", tenant_id):
        balance = Decimal(str(title.get("balance", "0")))
        if balance > 0:
            balances[title["customer_id"]] = balances.get(title["customer_id"], Decimal("0")) + balance
    names = {u["id"]: u.get("name", "") for u in db["users"] if u["tenant_id"] == tenant_id}
    today_iso = date.today().isoformat()
    customers = [c for c in scoped(db, "customers", tenant_id) if c["id"] in balances]
    pool = sorted(
        (
            c for c in customers
            if c.get("portfolio_id") == payload.portfolio_id
            and not is_suspended(c, today_iso)
            and c.get("stage") not in ("suspenso", "finalizado")
            and not (payload.only_unassigned and c.get("operator_id"))
        ),
        key=lambda c: (-balances[c["id"]], c["id"]),
    )
    moving = {c["id"] for c in pool}
    rows = {}
    for operator_id in dict.fromkeys(payload.operator_ids):
        current = [c for c in customers if c.get("operator_id") == operator_id]
        kept = [c for c in current if c["id"] not in moving]
        rows[operator_id] = {
            "id": operator_id,
            "name": names.get(operator_id, ""),
            "before_count": len(current),
            "before_amount": sum((balances[c["id"]] for c in current), Decimal("0")),
            "after_count": len(kept),
            "after_amount": sum((balances[c["id"]] for c in kept), Decimal("0")),
        }
    plan = []
    for customer in pool:
        row = min(rows.values(), key=lambda r: (r["after_count"], r["after_amount"], r["id"]))
        row["after_count"] += 1
        row["after_amount"] += balances[customer["id"]]
        plan.append((customer, row["id"]))
    return list(rows.values()), plan


@router.post("/customers/distribute")
def distribute_customers(
    payload: DistributeInput, user: dict = Depends(require("admin", "supervisor"))
):
    def operation(db):
        portfolio = get_scoped(db, "portfolios", payload.portfolio_id, user["tenant_id"])
        # a prévia recusa o mesmo que a aplicação recusaria
        allowed = {
            u["id"] for u in db["users"]
            if u["tenant_id"] == user["tenant_id"] and u["role"] == "operator"
            and u.get("active", True) and portfolio.get("team_id")
            and operator_team_id(db, u) == portfolio["team_id"]
        }
        if not allowed.issuperset(payload.operator_ids):
            raise HTTPException(422, "Operador fora da equipe da carteira")
        rows, plan = _distribution(db, user["tenant_id"], payload)
        if payload.apply:
            for customer, operator_id in plan:
                _assign_operator(db, user, customer, operator_id, "distribute")
                tags = customer.get("tags", [])
                if payload.prioritize and "prioridade" not in tags and len(tags) < MAX_TAGS:
                    customer["tags"] = [*tags, "prioridade"]
        return {
            "customers": len(plan),
            "applied": payload.apply,
            "operators": [
                {**r, "before_amount": str(r["before_amount"]), "after_amount": str(r["after_amount"])}
                for r in rows
            ],
        }

    if payload.apply:
        return change(operation)
    return operation(read())


class ClaimInput(BaseModel):
    status: Literal["confirmado", "cancelado"]


@router.post("/occurrences/{item_id}/claim")
def decide_claim(
    item_id: str,
    payload: ClaimInput,
    user: dict = Depends(require("admin", "supervisor")),
):
    """Só registra a conferência; o saldo continua mudando apenas por pagamento."""
    def operation(db):
        item = get_scoped(db, "occurrences", item_id, user["tenant_id"])
        if item.get("claim_status") != "a_confirmar":
            raise HTTPException(409, "Não há alegação de pagamento a confirmar")
        item["claim_status"] = payload.status
        audit(db, user, "claim", "occurrences", item_id, payload.status)
        return item

    return change(operation)


@router.post("/occurrences/{item_id}/pin")
def toggle_pin(item_id: str, user: dict = Depends(require("admin", "supervisor", "operator"))):
    def operation(db):
        item = require_record_access(db, "occurrences", item_id, user)
        item["pinned"] = not item.get("pinned", False)
        audit(db, user, "pin", "occurrences", item_id)
        return item

    return change(operation)


@router.post("/{resource}/{item_id}/deactivate")
def deactivate(
    resource: str, item_id: str, user: dict = Depends(require("admin", "supervisor"))
):
    if resource not in ("customers", "creditors", "portfolios", "contracts", "teams"):
        raise HTTPException(404, "Ação indisponível")

    def operation(db):
        item = get_scoped(db, resource, item_id, user["tenant_id"])
        item["status"] = "inactive"
        item["updated_at"] = now()
        audit(db, user, "deactivate", resource, item_id)
        return item

    return change(operation)
