"""Campanhas de negociação: vigência, credor, faixa de atraso e precedência sobre a regra do credor."""

from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.seguranca import require
from app.core.storage import change, read
from app.domain import campanhas
from app.domain.comum import audit, get_scoped, new_id, now, scoped
from app.domain.financial import charges, creditor_rules, money, strictest, title_creditors, ZERO
from app.domain.permissoes import require_customer_access, visible_records
from app.modules.cadastros import CREDITOR_LIMITS, _validate_creditor_rules

router = APIRouter(tags=["campaigns"])
POLICY_FIELDS = ("creditor_id", "valid_from", "valid_to", "delay_from", "delay_to", "precedence", "overrides")


class CampaignInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    creditor_id: str = ""  # vazio = todos os credores
    valid_from: date
    valid_to: date | None = None
    delay_from: int = Field(0, ge=0, le=36500)
    delay_to: int | None = Field(None, ge=0, le=36500)
    precedence: int = Field(0, ge=0, le=100)
    overrides: dict[str, str] = Field(max_length=len(CREDITOR_LIMITS))


class CampaignPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    creditor_id: str | None = None
    valid_from: date | None = None
    valid_to: date | None = None
    clear_valid_to: bool = False
    delay_from: int | None = Field(None, ge=0, le=36500)
    delay_to: int | None = Field(None, ge=0, le=36500)
    clear_delay_to: bool = False
    precedence: int | None = Field(None, ge=0, le=100)
    overrides: dict[str, str] | None = Field(None, max_length=len(CREDITOR_LIMITS))


class CampaignStatus(BaseModel):
    status: Literal["active", "inactive"]


class CompareInput(BaseModel):
    customer_id: str
    receivable_ids: list[str] = Field(min_length=1, max_length=50)
    campaign_a: str = ""  # vazio = regra do credor, sem campanha
    campaign_b: str = ""
    calc_date: date | None = None


def _normalized(db: dict, tenant_id: str, fields: dict) -> dict:
    if fields["creditor_id"] and not any(c["id"] == fields["creditor_id"] for c in scoped(db, "creditors", tenant_id)):
        raise HTTPException(422, "Credor não encontrado")
    if fields["valid_to"] and fields["valid_to"] < fields["valid_from"]:
        raise HTTPException(422, "O fim da vigência não pode ser anterior ao início")
    if fields["delay_to"] is not None and fields["delay_to"] < fields["delay_from"]:
        raise HTTPException(422, "O atraso final não pode ser menor que o inicial")
    overrides = dict(fields["overrides"])
    if not overrides or set(overrides) - set(CREDITOR_LIMITS):
        raise HTTPException(422, "Informe ao menos uma condição válida")
    _validate_creditor_rules(overrides)  # mesmos limites da regra do credor; devolve os valores normalizados
    return {
        **fields, "overrides": overrides,
        "valid_from": fields["valid_from"].isoformat(),
        "valid_to": fields["valid_to"].isoformat() if fields["valid_to"] else "",
    }


@router.get("/campaigns")
def list_campaigns(user: dict = Depends(require("admin", "supervisor"))):
    db = read()
    tenant_id = user["tenant_id"]
    return {
        "campaigns": sorted(scoped(db, "campaigns", tenant_id), key=lambda c: c["created_at"]),
        "creditors": [{"id": c["id"], "name": c.get("name", "")} for c in scoped(db, "creditors", tenant_id)],
    }


@router.post("/campaigns")
def create_campaign(payload: CampaignInput, user: dict = Depends(require("admin"))):
    def operation(db):
        fields = _normalized(db, user["tenant_id"], payload.model_dump(exclude={"name"}))
        campaign = {
            "id": new_id(), "tenant_id": user["tenant_id"], "name": payload.name.strip(), **fields,
            "version": 1, "status": "inactive", "created_at": now(), "created_by": user["name"],
        }
        db["records"].setdefault("campaigns", []).append(campaign)
        audit(db, user, "campaign_create", "campaigns", campaign["id"], campaign["name"])
        return campaign

    return change(operation)


@router.patch("/campaigns/{campaign_id}")
def update_campaign(campaign_id: str, payload: CampaignPatch, user: dict = Depends(require("admin"))):
    sent = payload.model_dump(exclude_unset=True, exclude={"name", "clear_valid_to", "clear_delay_to"})

    def operation(db):
        campaign = get_scoped(db, "campaigns", campaign_id, user["tenant_id"])
        merged = {key: campaign[key] for key in POLICY_FIELDS}
        merged["valid_from"] = date.fromisoformat(merged["valid_from"])
        merged["valid_to"] = date.fromisoformat(merged["valid_to"]) if merged["valid_to"] else None
        merged.update(sent)
        if payload.clear_valid_to:
            merged["valid_to"] = None
        if payload.clear_delay_to:
            merged["delay_to"] = None
        fields = _normalized(db, user["tenant_id"], merged)
        changed = any(fields[key] != campaign[key] for key in POLICY_FIELDS)
        if changed:
            campaign["version"] += 1  # as propostas já feitas guardam a versão e as condições que usaram
        campaign.update(**fields, name=(payload.name or campaign["name"]).strip(), updated_at=now())
        audit(db, user, "campaign_update", "campaigns", campaign_id, f"v{campaign['version']}")
        return campaign

    return change(operation)


@router.post("/campaigns/{campaign_id}/status")
def set_campaign_status(campaign_id: str, payload: CampaignStatus, user: dict = Depends(require("admin"))):
    def operation(db):
        campaign = get_scoped(db, "campaigns", campaign_id, user["tenant_id"])
        campaign["status"] = payload.status
        campaign["updated_at"] = now()
        audit(db, user, f"campaign_{payload.status}", "campaigns", campaign_id, campaign["name"])
        return campaign

    return change(operation)


def _side(db: dict, user: dict, customer: dict, titles: list[dict], campaign_id: str, calc_date: date) -> dict:
    """Regra do credor com a campanha pedida (ativa ou não) aplicada onde ela valeria."""
    campaign = get_scoped(db, "campaigns", campaign_id, user["tenant_id"]) if campaign_id else None
    today = date.today()
    rows, all_rules = [], []
    for title, creditor in zip(titles, title_creditors(db, user["tenant_id"], customer, titles)):
        rules = creditor_rules(creditor)
        reason = ""
        if campaign:
            # na comparação vale a condição do título, mesmo que a campanha ainda esteja inativa
            reason = campanhas.mismatch({**campaign, "status": "active"}, creditor.get("id", ""),
                                        date.fromisoformat(title["due_date"]), today, calc_date)
            if not reason:
                rules = campanhas.with_overrides(rules, campaign)
        extra = charges(money(title["balance"]), date.fromisoformat(title["due_date"]), calc_date, rules)
        updated = money(title["balance"]) + extra["fine"] + extra["interest"] + extra["fees"]
        all_rules.append(rules)
        rows.append({"receivable_id": title["id"], "number": title.get("number", ""),
                     "applied": bool(campaign) and not reason,
                     "reason": reason if campaign else "Regra do credor", "updated": str(updated)})
    limits = strictest(all_rules)
    return {
        "campaign": {"id": campaign["id"], "name": campaign["name"], "version": campaign["version"],
                     "status": campaign["status"]} if campaign else None,
        "titles": rows,
        "updated": str(sum((Decimal(r["updated"]) for r in rows), ZERO)),
        "limits": {k: str(v) for k, v in limits.items()},
    }


@router.post("/campaigns/compare")
def compare_campaigns(payload: CompareInput, user: dict = Depends(require("admin", "supervisor"))):
    """Mesmos títulos, duas políticas: nada é gravado."""
    db = read()
    customer = require_customer_access(db, user, payload.customer_id)
    titles = [t for t in visible_records(db, "receivables", user)
              if t["customer_id"] == payload.customer_id and t["id"] in payload.receivable_ids]
    if len(titles) != len(set(payload.receivable_ids)):
        raise HTTPException(404, "Título não encontrado para este cliente")
    calc_date = payload.calc_date or date.today()
    if calc_date < date.today():
        raise HTTPException(422, "A data do cálculo não pode estar no passado")
    return {
        "calc_date": calc_date.isoformat(),
        "a": _side(db, user, customer, titles, payload.campaign_a, calc_date),
        "b": _side(db, user, customer, titles, payload.campaign_b, calc_date),
    }
