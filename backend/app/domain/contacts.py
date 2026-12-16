"""Contatos e referências do cliente.

`phone`, `email` e endereço do cliente são a cópia do contato principal, para que busca,
fila, agentes e telas continuem lendo os campos de sempre.
"""

from fastapi import HTTPException

from app.domain.comum import new_id

KINDS = ("phone", "email", "address")
ADDRESS_EXTRA = ("city", "state", "zip_code")
ADDRESS_KEYS = ("address", *ADDRESS_EXTRA)
FLAGS = ("is_contact", "whatsapp", "blocked")
RELATIONS = (
    "avalista", "conjuge", "fiador", "devedor_solidario", "socio", "representante",
    "responsavel", "procurador", "mae", "pai", "vizinho", "outros",
)
MAX_CONTACTS = 30
MAX_REFERENCES = 20


def digits(value) -> str:
    return "".join(c for c in str(value or "") if c.isdigit())


def _entry(entry_id: str, kind: str, value: str, **extra) -> dict:
    return {"id": entry_id, "kind": kind, "value": value, "label": "", "active": True,
            **{flag: False for flag in FLAGS}, **extra}


def contacts_of(customer: dict) -> list[dict]:
    """Cliente sem lista gravada: o telefone, o e-mail e o endereço atuais são os contatos."""
    if "contacts" in customer:
        return customer["contacts"]
    found = [_entry(f"legacy-{k}", k, str(customer[k])) for k in ("phone", "email") if customer.get(k)]
    if any(customer.get(k) for k in ADDRESS_KEYS):
        found.append(_entry(
            "legacy-address", "address", str(customer.get("address", "")),
            **{k: str(customer.get(k, "")) for k in ADDRESS_EXTRA},
        ))
    return found


def usable(contact: dict) -> bool:
    return contact["active"] and not contact["blocked"]


def primary(contacts: list[dict], kind: str) -> dict | None:
    options = [c for c in contacts if c["kind"] == kind and usable(c)]
    return next((c for c in options if c["is_contact"]), options[0] if options else None)


def apply_primary(customer: dict) -> None:
    for kind in ("phone", "email"):
        chosen = primary(customer["contacts"], kind)
        customer[kind] = chosen["value"] if chosen else ""
    chosen = primary(customer["contacts"], "address") or {}
    customer["address"] = chosen.get("value", "")
    for key in ADDRESS_EXTRA:
        customer[key] = chosen.get(key, "")


def sync_legacy(customer: dict, changed: dict) -> None:
    """Edição pelos campos antigos atualiza o contato principal da lista."""
    contacts = customer["contacts"]
    for kind in KINDS:
        keys = ADDRESS_KEYS if kind == "address" else (kind,)
        if not any(k in changed for k in keys):
            continue
        current = primary(contacts, kind)
        value_key = "address" if kind == "address" else kind
        value = str(changed.get(value_key, (current or {}).get("value", ""))).strip()
        extra = {
            k: str(changed.get(k, (current or {}).get(k, ""))).strip() for k in ADDRESS_EXTRA
        } if kind == "address" else {}
        if not value and not any(extra.values()):
            if current:
                current["active"] = False
            continue
        same = next((c for c in contacts if c["kind"] == kind and c["value"] == value
                     and c is not current), None)
        if same:
            same.update(extra, active=True, is_contact=True)
            if current:
                current["is_contact"] = False
        elif current:
            current.update(extra, value=value)
        else:
            contacts.append(_entry(new_id(), kind, value, **extra))
    apply_primary(customer)


def _keep_ids(items: list, existing: list[dict], limit: int, what: str) -> dict[str, dict]:
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        raise HTTPException(422, f"{what} inválidos")
    if len(items) > limit:
        raise HTTPException(422, f"Máximo de {limit} {what.lower()}")
    known = {item["id"]: item for item in existing}
    if not known.keys() <= {item.get("id") for item in items}:
        raise HTTPException(422, f"{what} não podem ser apagados, apenas inativados")
    return known


def normalize_contacts(items: list, existing: list[dict], operator: bool = False) -> list[dict]:
    known = _keep_ids(items, existing, MAX_CONTACTS, "Contatos")
    result, seen = [], set()
    for raw in items:
        old = known.get(raw.get("id"))
        kind = raw.get("kind")
        if kind not in KINDS or (old and old["kind"] != kind):
            raise HTTPException(422, "Tipo de contato inválido")
        value = " ".join(str(raw.get("value", "")).split())
        extra = {k: str(raw.get(k, "")).strip()[:80] for k in ADDRESS_EXTRA} if kind == "address" else {}
        if kind == "phone" and not 8 <= len(digits(value)) <= 13:
            raise HTTPException(422, f"Telefone inválido: {value}")
        if kind == "email" and ("@" not in value or " " in value):
            raise HTTPException(422, f"E-mail inválido: {value}")
        if len(value) > 200 or (not value and not any(extra.values())):
            raise HTTPException(422, "Informe o contato (até 200 caracteres)")
        key = (kind, digits(value) if kind == "phone" else value.casefold(), *extra.values())
        if key in seen:
            raise HTTPException(422, f"Contato repetido: {value}")
        seen.add(key)
        entry = {
            "id": old["id"] if old else new_id(), "kind": kind, "value": value,
            "label": str(raw.get("label", "")).strip()[:60],
            "active": bool(raw.get("active", True)),
            **{flag: bool(raw.get(flag, False)) for flag in FLAGS}, **extra,
        }
        if operator and old and old["blocked"] and not (entry["blocked"] and entry["value"] == old["value"]):
            raise HTTPException(403, "Somente supervisor altera contato bloqueado")
        result.append(entry)
    return result


def normalize_references(items: list, existing: list[dict]) -> list[dict]:
    known = _keep_ids(items, existing, MAX_REFERENCES, "Referências")
    result = []
    for raw in items:
        old = known.get(raw.get("id"))
        name = " ".join(str(raw.get("name", "")).split())[:120]
        if not name:
            raise HTTPException(422, "Informe o nome da referência")
        if raw.get("relation") not in RELATIONS:
            raise HTTPException(422, "Vínculo inválido")
        document = digits(raw.get("document"))
        if document and len(document) not in (11, 14):
            raise HTTPException(422, "Documento da referência deve ter 11 ou 14 dígitos")
        result.append({
            "id": old["id"] if old else new_id(), "relation": raw["relation"], "name": name,
            "document": document, "phone": str(raw.get("phone", "")).strip()[:30],
            "active": bool(raw.get("active", True)),
        })
    return result


def check_call_phone(customer: dict, phone, direction) -> None:
    match = [c for c in contacts_of(customer)
             if c["kind"] == "phone" and digits(c["value"]) == digits(phone)]
    if not match:
        raise HTTPException(422, "Telefone não pertence ao cliente")
    if direction != "receptivo" and not any(usable(c) for c in match):
        raise HTTPException(422, "Telefone bloqueado ou inativo")
