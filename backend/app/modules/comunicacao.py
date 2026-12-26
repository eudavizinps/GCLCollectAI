"""Mensagens de e-mail ao cliente: rascunho, tentativa e retornos de um provedor simulado.

A aplicação só prova o que registra: rascunho e tentativa. Aceite, entrega, falha e resposta
dependem do provedor; aqui o provedor é simulado e nada sai da máquina.
"""

from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.seguranca import current_user, require
from app.core.storage import change, read
from app.domain.comum import audit, get_scoped, new_id, now, scoped
from app.domain.contacts import contacts_of
from app.domain.permissoes import require_customer_access

router = APIRouter(tags=["messages"])
STATES = {
    "draft": "Rascunho", "attempted": "Tentativa de envio", "accepted": "Aceita pelo provedor",
    "delivered": "Entregue", "failed": "Falha", "replied": "Resposta do cliente",
}
# o que o provedor pode informar a partir de cada situação
NEXT = {"accepted": ("delivered", "failed"), "delivered": ("replied",)}
SENDABLE = ("draft", "failed")
FAILING_DOMAIN = "@falha.example"  # shortcut: o provedor simulado recusa só esse domínio; trocar pelo provedor real na 6B
TEMPLATES = {
    "primeiro_contato": {
        "version": 1, "label": "Primeiro contato", "subject": "Contato sobre pendência financeira",
        "body": "Olá, {nome}.\n\nIdentificamos pendências em seu nome, no total de {saldo}. "
                "Responda este e-mail para conversarmos sobre as condições de regularização.",
    },
    "lembrete": {
        "version": 1, "label": "Lembrete", "subject": "Lembrete de valores em aberto",
        "body": "Olá, {nome}.\n\nLembramos que há valores em aberto no total de {saldo}. "
                "Caso já tenha pago, desconsidere esta mensagem.",
    },
}


class MessageInput(BaseModel):
    contact_id: str
    contract_id: str = ""
    template_key: str = ""  # vazio = texto livre
    subject: str = Field("", max_length=150)
    body: str = Field("", max_length=5000)


class MessagePatch(BaseModel):
    contact_id: str | None = None
    contract_id: str | None = None
    subject: str | None = Field(None, max_length=150)
    body: str | None = Field(None, max_length=5000)


class ProviderEvent(BaseModel):
    event_id: str = Field(min_length=1, max_length=80)  # identificador do evento no provedor
    type: Literal["delivered", "failed", "replied"]
    detail: str = Field("", max_length=200)


def brl(value: Decimal) -> str:
    return f"R$ {value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _event(message: dict, state: str, by: str, detail: str = "", external: bool = False, **extra) -> None:
    message["events"].append({"id": new_id(), "state": state, "at": now(), "by": by, "detail": detail,
                              "external": external, "attempt": message["attempts"], **extra})
    message["status"] = state
    message["updated_at"] = now()


def _email_contact(customer: dict, contact_id: str) -> dict:
    contact = next((c for c in contacts_of(customer) if c["id"] == contact_id and c["kind"] == "email"), None)
    if not contact:
        raise HTTPException(422, "Escolha um e-mail cadastrado do cliente")
    return contact


def _check_contract(db: dict, user: dict, customer_id: str, contract_id: str) -> None:
    if contract_id and not any(c["id"] == contract_id and c.get("customer_id") == customer_id
                               for c in scoped(db, "contracts", user["tenant_id"])):
        raise HTTPException(422, "Contrato não pertence ao cliente")


def _load(db: dict, user: dict, message_id: str) -> tuple[dict, dict]:
    message = get_scoped(db, "messages", message_id, user["tenant_id"])
    return message, require_customer_access(db, user, message["customer_id"])


def _render(db: dict, user: dict, customer: dict, key: str) -> dict:
    template = TEMPLATES.get(key)
    if not template:
        raise HTTPException(422, "Modelo inexistente")
    balance = sum((Decimal(str(t.get("balance", "0"))) for t in scoped(db, "receivables", user["tenant_id"])
                   if t.get("customer_id") == customer["id"] and Decimal(str(t.get("balance", "0"))) > 0), Decimal("0"))
    values = {"nome": customer.get("name", ""), "saldo": brl(balance)}
    return {"subject": template["subject"], "body": template["body"].format(**values)}


@router.get("/message-templates")
def message_templates(user: dict = Depends(current_user)):
    return [{"key": key, "label": t["label"], "version": t["version"]} for key, t in TEMPLATES.items()]


@router.get("/customers/{customer_id}/messages")
def customer_messages(customer_id: str, user: dict = Depends(current_user)):
    db = read()
    require_customer_access(db, user, customer_id)
    items = [m for m in scoped(db, "messages", user["tenant_id"]) if m["customer_id"] == customer_id]
    return sorted(items, key=lambda m: m["created_at"], reverse=True)


@router.post("/customers/{customer_id}/messages")
def create_message(customer_id: str, payload: MessageInput, user: dict = Depends(current_user)):
    def operation(db):
        customer = require_customer_access(db, user, customer_id)
        contact = _email_contact(customer, payload.contact_id)
        _check_contract(db, user, customer_id, payload.contract_id)
        text = {"subject": payload.subject.strip(), "body": payload.body.strip()}
        if payload.template_key:
            if text["subject"] or text["body"]:
                raise HTTPException(422, "Use o modelo ou o texto livre, não os dois")
            text = _render(db, user, customer, payload.template_key)
        if not text["subject"] or not text["body"]:
            raise HTTPException(422, "Informe assunto e texto")
        message = {
            "id": new_id(), "tenant_id": user["tenant_id"], "customer_id": customer_id, "channel": "email",
            "contract_id": payload.contract_id, "contact_id": contact["id"], "contact_value": contact["value"],
            "template_key": payload.template_key,
            "template_version": TEMPLATES[payload.template_key]["version"] if payload.template_key else 0,
            **text, "status": "draft", "attempts": 0, "events": [],
            "created_by": user["name"], "created_at": now(),
        }
        _event(message, "draft", user["name"])
        db["records"].setdefault("messages", []).append(message)
        audit(db, user, "message_draft", "messages", message["id"])
        return message

    return change(operation)


@router.patch("/messages/{message_id}")
def edit_message(message_id: str, payload: MessagePatch, user: dict = Depends(current_user)):
    def operation(db):
        message, customer = _load(db, user, message_id)
        if message["status"] not in SENDABLE:  # após falha dá para corrigir o endereço ou o texto antes de tentar de novo
            raise HTTPException(409, "Só o rascunho ou a mensagem com falha pode ser editada")
        changes = payload.model_dump(exclude_unset=True)
        if "contact_id" in changes:
            contact = _email_contact(customer, changes["contact_id"])
            message.update(contact_id=contact["id"], contact_value=contact["value"])
        if "contract_id" in changes:
            _check_contract(db, user, customer["id"], changes["contract_id"])
            message["contract_id"] = changes["contract_id"]
        for key in ("subject", "body"):
            if key in changes:
                if not changes[key].strip():
                    raise HTTPException(422, "Informe assunto e texto")
                message[key] = changes[key].strip()
        message["updated_at"] = now()
        audit(db, user, "message_edit", "messages", message_id)
        return message

    return change(operation)


def _provider(address: str) -> tuple[str, str]:
    """Provedor simulado: aceita tudo, menos o domínio de teste que sempre recusa."""
    if address.lower().endswith(FAILING_DOMAIN):
        return "failed", "Caixa postal inexistente (simulado)"
    return "accepted", f"sim-{new_id()[:8]}"


@router.post("/messages/{message_id}/send")
def send_message(message_id: str, user: dict = Depends(current_user)):
    """Rascunho ou nova tentativa após falha. O bloqueio do contato vale no momento da tentativa."""
    def operation(db):
        message, customer = _load(db, user, message_id)
        if message["status"] not in SENDABLE:
            raise HTTPException(409, "Somente rascunho ou mensagem com falha pode ser enviada")
        contact = next((c for c in contacts_of(customer) if c["id"] == message["contact_id"]), None)
        if not contact or not contact["active"] or contact["blocked"]:
            raise HTTPException(409, "Contato bloqueado ou inativo: escolha outro e-mail")
        message["attempts"] += 1
        _event(message, "attempted", user["name"], f"Para {contact['value']}")
        state, info = _provider(contact["value"])
        if state == "accepted":
            message["provider_ref"] = info
            _event(message, "accepted", "provedor simulado", f"Protocolo {info}", external=True, provider_ref=info)
        else:
            _event(message, "failed", "provedor simulado", info, external=True)
        audit(db, user, "message_send", "messages", message_id, state)
        return message

    return change(operation)


@router.post("/messages/{message_id}/provider-events")
def provider_event(message_id: str, payload: ProviderEvent, user: dict = Depends(require("admin", "supervisor"))):
    """Retorno do provedor (simulado, acionado à mão). Repetir o mesmo evento não duplica nada."""
    def operation(db):
        message, _ = _load(db, user, message_id)
        if any(e.get("event_id") == payload.event_id for e in message["events"]):
            return message
        same_attempt = [e["state"] for e in message["events"] if e["attempt"] == message["attempts"]]
        if payload.type in same_attempt:
            return message
        if payload.type not in NEXT.get(message["status"], ()):
            raise HTTPException(409, f"Evento fora de ordem: a mensagem está em '{STATES[message['status']]}'")
        _event(message, payload.type, "provedor simulado", payload.detail.strip(), external=True,
               event_id=payload.event_id)
        audit(db, user, "message_provider_event", "messages", message_id, payload.type)
        return message

    return change(operation)
