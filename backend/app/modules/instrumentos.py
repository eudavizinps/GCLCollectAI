"""Instrumentos de cobrança (Pix simulado) vinculados à parcela do acordo.

Gerar ou cancelar um instrumento não mexe em saldo, parcela nem pagamento. O saldo só muda quando
um retorno do provedor (simulado) é validado: ele entra pelo mesmo registro e confirmação de
pagamento do lançamento interno, com as mesmas alocações. O que não bate fica como evento pendente
de revisão, com os dados originais preservados. Pagamentos manuais seguem sendo lançamentos internos.
"""

from datetime import date, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.seguranca import require
from app.core.storage import change, read
from app.domain.comum import audit, get_scoped, new_id, notify, now, scoped
from app.domain.financial import ZERO, money
from app.domain.permissoes import require_record_access, visible_records
from app.modules.financeiro import confirm_in, open_amount, register_payment, reverse_in

router = APIRouter(tags=["instruments"])
EXPIRY_DAYS = 3  # depois do vencimento (ou de hoje, se já venceu)
ROLES = ("admin", "supervisor", "operator")


def effective_status(item: dict) -> str:
    """Expiração é lida da data: não há rotina que a grave."""
    if item["status"] == "pending" and item["expires_at"] < date.today().isoformat():
        return "expired"
    return item["status"]


def with_status(item: dict) -> dict:
    return {**item, "status": effective_status(item)}


@router.post("/agreements/{agreement_id}/installments/{number}/pix")
def issue_pix(agreement_id: str, number: int, user: dict = Depends(require(*ROLES))):
    def operation(db):
        agreement = require_record_access(db, "agreements", agreement_id, user)
        if agreement["status"] != "active":
            raise HTTPException(409, "Somente acordo ativo gera instrumento de cobrança")
        part = next((p for p in agreement["schedule"] if p["number"] == number), None)
        if not part:
            raise HTTPException(404, "Parcela não encontrada")
        remaining = money(part["amount"]) - money(part["paid"])
        if remaining <= ZERO:
            raise HTTPException(409, "Parcela já paga")
        if any(i["agreement_id"] == agreement_id and i["installment"] == number and effective_status(i) == "pending"
               for i in scoped(db, "payment_instruments", user["tenant_id"])):
            raise HTTPException(409, "A parcela já tem um Pix aguardando pagamento: cancele-o para gerar outro")
        ref = f"SIM-{new_id()[:12]}"
        item = {
            "id": new_id(), "tenant_id": user["tenant_id"], "agreement_id": agreement_id,
            "customer_id": agreement["customer_id"], "installment": number, "kind": "pix",
            "amount": str(remaining), "due_date": part["due_date"],
            "expires_at": (max(date.fromisoformat(part["due_date"]), date.today()) + timedelta(days=EXPIRY_DAYS)).isoformat(),
            "status": "pending", "origin": "simulado", "external_ref": ref,
            "copy_paste": f"PIX-SIMULADO-{ref}",  # texto fictício: não é um código de pagamento real
            "created_by": user["name"], "created_at": now(), "updated_at": now(),
        }
        db["records"].setdefault("payment_instruments", []).append(item)
        audit(db, user, "pix_issue", "payment_instruments", item["id"], f"parcela {number}")
        return item

    return change(operation)


@router.post("/payment-instruments/{item_id}/cancel")
def cancel_instrument(item_id: str, user: dict = Depends(require(*ROLES))):
    def operation(db):
        item = require_record_access(db, "payment_instruments", item_id, user)
        if effective_status(item) != "pending":
            raise HTTPException(409, "Só o instrumento aguardando pagamento pode ser cancelado")
        item.update(status="cancelled", updated_at=now())
        audit(db, user, "pix_cancel", "payment_instruments", item_id)
        return item

    return change(operation)


@router.get("/payment-instruments")
def list_instruments(
    agreement_id: str = "", customer: str = "", contract: str = "",
    status: str = Query("", pattern="^(|pending|expired|cancelled|paid|refunded)$"),
    page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=100),
    user: dict = Depends(require(*ROLES)),
):
    """Consulta por situação, cliente (nome) ou contrato (número)."""
    db = read()
    tenant_id = user["tenant_id"]
    names = {c["id"]: c.get("name", "") for c in scoped(db, "customers", tenant_id)}
    contracts = {c["id"]: str(c.get("number", "")) for c in scoped(db, "contracts", tenant_id)}
    agreements = {a["id"]: a for a in scoped(db, "agreements", tenant_id)}
    titles = {t["id"]: t for t in scoped(db, "receivables", tenant_id)}
    rows = []
    for raw in visible_records(db, "payment_instruments", user):
        item = with_status(raw)
        agreement = agreements.get(item["agreement_id"], {})
        numbers = sorted({contracts.get(titles.get(r, {}).get("contract_id"), "") for r in agreement.get("receivable_ids", [])} - {""})
        row = {**item, "customer_name": names.get(item["customer_id"], ""), "contracts": numbers,
               "agreement_number": agreement.get("number", "")}
        if (
            (agreement_id and item["agreement_id"] != agreement_id)
            or (status and item["status"] != status)
            or (customer and customer.casefold() not in row["customer_name"].casefold())
            or (contract and not any(contract.casefold() in n.casefold() for n in numbers))
        ):
            continue
        rows.append(row)
    rows.sort(key=lambda r: r["created_at"], reverse=True)
    return {"items": rows[(page - 1) * size: page * size], "total": len(rows), "page": page, "size": size}


class ProviderEvent(BaseModel):
    event_id: str = Field(min_length=1, max_length=80)  # identificador do evento no provedor
    external_ref: str = Field(min_length=1, max_length=80)
    type: Literal["paid", "refunded"]
    amount: Decimal = Field(gt=0)


class Resolution(BaseModel):
    action: Literal["accept", "reject"]
    note: str = Field("", max_length=500)


def _paid_blockers(db: dict, instrument: dict | None, amount: Decimal) -> tuple[str, str]:
    """(impedimento absoluto, divergência que a revisão pode aceitar)."""
    if not instrument:
        return "Vínculo não encontrado: nenhum Pix com essa referência", ""
    if instrument["status"] in ("paid", "refunded"):
        return "Pix já liquidado: recebimento repetido com outro identificador", ""
    agreement = get_scoped(db, "agreements", instrument["agreement_id"], instrument["tenant_id"])
    if agreement["status"] != "active":
        return "Acordo inativo", ""
    if amount > open_amount(agreement, instrument["installment"]):
        return "Valor acima do que a parcela tem em aberto", ""
    status = effective_status(instrument)
    if status != "pending":
        return "", f"Pix {'cancelado' if status == 'cancelled' else 'expirado'} antes do recebimento"
    if amount != money(instrument["amount"]):
        return "", f"Valor divergente: recebido R$ {amount}, esperado R$ {instrument['amount']}"
    return "", ""


def _settle(db: dict, user: dict, instrument: dict, amount: Decimal, event_id: str) -> dict:
    """Mesma trilha do lançamento interno: registra o pagamento e o confirma na parcela do Pix."""
    agreement = get_scoped(db, "agreements", instrument["agreement_id"], user["tenant_id"])
    payment = register_payment(
        db, user, agreement, amount, "pix", instrument["external_ref"], instrument["installment"],
        extra={"origin": "pix_simulado", "instrument_id": instrument["id"], "event_id": event_id},
    )
    confirm_in(db, user, payment["id"])
    instrument.update(status="paid", paid_amount=str(amount), paid_at=now(), payment_id=payment["id"], updated_at=now())
    return payment


def _refund_blocker(db: dict, instrument: dict | None, amount: Decimal) -> str:
    if not instrument:
        return "Vínculo não encontrado: nenhum Pix com essa referência"
    if instrument["status"] != "paid":
        return "Estorno de um Pix que não está liquidado"
    payment = get_scoped(db, "payments", instrument["payment_id"], instrument["tenant_id"])
    if payment["status"] != "confirmed":
        return "O pagamento vinculado já foi estornado"
    if amount != money(instrument["paid_amount"]):
        return f"Valor do estorno diferente do recebido (R$ {instrument['paid_amount']})"
    return ""


def _refund(db: dict, user: dict, instrument: dict) -> None:
    reverse_in(db, user, instrument["payment_id"])
    instrument.update(status="refunded", updated_at=now())


@router.post("/payment-instruments/provider-events")
def provider_event(payload: ProviderEvent, user: dict = Depends(require("admin", "supervisor"))):
    """Retorno do provedor (simulado, acionado à mão). Repetir o mesmo evento não faz nada."""
    def operation(db):
        tenant_id = user["tenant_id"]
        known = next((e for e in scoped(db, "instrument_events", tenant_id) if e["event_id"] == payload.event_id), None)
        if known:
            return {**known, "duplicate": True}
        instrument = next((i for i in scoped(db, "payment_instruments", tenant_id)
                           if i["external_ref"] == payload.external_ref), None)
        amount = money(payload.amount)
        event = {
            "id": new_id(), "tenant_id": tenant_id, "event_id": payload.event_id,
            "external_ref": payload.external_ref, "instrument_id": instrument["id"] if instrument else "",
            "type": payload.type, "amount": str(amount), "received_at": now(), "received_by": user["name"],
            "status": "applied", "reason": "", "payment_id": "",
        }
        if payload.type == "paid":
            hard, soft = _paid_blockers(db, instrument, amount)
            event["reason"] = hard or soft
            if not event["reason"]:
                event["payment_id"] = _settle(db, user, instrument, amount, payload.event_id)["id"]
        else:
            event["reason"] = _refund_blocker(db, instrument, amount)
            if not event["reason"]:
                event["payment_id"] = instrument["payment_id"]
                _refund(db, user, instrument)
        if event["reason"]:
            event["status"] = "pending_review"
            notify(db, tenant_id, "Evento do Pix aguarda revisão", "/app/pagamentos")
        db["records"].setdefault("instrument_events", []).append(event)
        audit(db, user, "pix_event", "instrument_events", event["id"], f"{payload.type} {event['status']}")
        return {**event, "duplicate": False}

    return change(operation)


@router.post("/instrument-events/{event_id}/resolve")
def resolve_event(event_id: str, payload: Resolution, user: dict = Depends(require("admin", "supervisor"))):
    """Quem resolve divergências: admin ou supervisor, os mesmos perfis que confirmam pagamentos."""
    def operation(db):
        event = get_scoped(db, "instrument_events", event_id, user["tenant_id"])
        if event["status"] != "pending_review":
            raise HTTPException(409, "O evento já foi resolvido")
        instrument = next((i for i in scoped(db, "payment_instruments", user["tenant_id"])
                           if i["id"] == event["instrument_id"]), None)
        amount = money(event["amount"])
        if payload.action == "accept":
            if event["type"] == "paid":
                hard, _ = _paid_blockers(db, instrument, amount)
                if hard:
                    raise HTTPException(409, f"Não dá para aceitar: {hard}. Rejeite o evento.")
                event["payment_id"] = _settle(db, user, instrument, amount, event["event_id"])["id"]
            else:
                if not instrument or instrument["status"] != "paid":
                    raise HTTPException(409, "Não dá para aceitar: o Pix não está liquidado. Rejeite o evento.")
                event["payment_id"] = instrument["payment_id"]
                _refund(db, user, instrument)
        event.update(status="applied" if payload.action == "accept" else "rejected",
                     resolved_by=user["name"], resolved_at=now(), note=payload.note.strip())
        audit(db, user, f"pix_event_{payload.action}", "instrument_events", event_id, payload.note.strip())
        return event

    return change(operation)


@router.get("/instrument-events")
def list_events(
    status: str = Query("", pattern="^(|applied|pending_review|rejected)$"),
    page: int = Query(1, ge=1), size: int = Query(10, ge=1, le=100),
    user: dict = Depends(require("admin", "supervisor")),
):
    db = read()
    rows = sorted((e for e in scoped(db, "instrument_events", user["tenant_id"]) if not status or e["status"] == status),
                  key=lambda e: e["received_at"], reverse=True)
    return {"items": rows[(page - 1) * size: page * size], "total": len(rows), "page": page, "size": size}
