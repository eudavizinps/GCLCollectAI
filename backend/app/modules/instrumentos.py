"""Instrumentos de cobrança (Pix simulado) vinculados à parcela do acordo.

Gerar ou cancelar um instrumento não mexe em saldo, parcela nem pagamento: a liquidação e a
conciliação com retorno do provedor ficam para a etapa 7B. Pagamentos manuais seguem sendo
lançamentos internos.
"""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.seguranca import require
from app.core.storage import change, read
from app.domain.comum import audit, new_id, now, scoped
from app.domain.financial import ZERO, money
from app.domain.permissoes import require_record_access, visible_records

router = APIRouter(tags=["instruments"])
EXPIRY_DAYS = 3  # depois do vencimento (ou de hoje, se já venceu)
STATUSES = ("pending", "expired", "cancelled")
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
    status: str = Query("", pattern="^(|pending|expired|cancelled)$"),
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
