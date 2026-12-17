"""Conciliação somente de leitura. Os registros recebidos pertencem à empresa da sessão."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone

from app.domain.financial import ZERO, money

BR_TZ = timezone(timedelta(hours=-3))


def instant(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=BR_TZ)


def local_day(value: str) -> str:
    return instant(value).astimezone(BR_TZ).date().isoformat()


def reconcile_promises(occurrences: list, payments: list, today: str) -> dict:
    """Atribui cada parcela de pagamento a no máximo uma promessa ainda em aberto."""
    groups = defaultdict(list)
    results = {}
    for occurrence in occurrences:
        if not occurrence.get("at") or not occurrence.get("promise_date"):
            continue
        amount = money(occurrence["promise_amount"]) if occurrence.get("promise_amount") else ZERO
        row = {
            "id": occurrence["id"], "start": instant(occurrence["at"]), "due": occurrence["promise_date"],
            "titles": set(occurrence.get("receivable_ids") or []), "amount": amount,
            "paid": ZERO, "on_time": ZERO, "review": amount <= 0,
        }
        groups[occurrence["customer_id"]].append(row)

    # Promessa feita depois que a anterior venceu, sobre os mesmos títulos, a substitui.
    for rows in groups.values():
        for row in rows:
            row["replaced_at"] = min((
                new["start"] for new in rows
                if new["start"] > row["start"] and new["start"].astimezone(BR_TZ).date().isoformat() > row["due"]
                and (not row["titles"] or not new["titles"] or row["titles"] & new["titles"])
            ), default=None)

    confirmed = sorted((p for p in payments if p.get("status") == "confirmed" and p.get("confirmed_at")
                        and p["customer_id"] in groups), key=lambda p: (instant(p["confirmed_at"]), p.get("id", "")))
    for payment in confirmed:
        at = instant(payment["confirmed_at"])
        day = at.astimezone(BR_TZ).date().isoformat()
        if day > today:
            continue
        open_rows = [r for r in groups[payment["customer_id"]] if r["start"] <= at
                     and (r["amount"] <= 0 or r["paid"] < r["amount"])
                     and (not r["replaced_at"] or at < r["replaced_at"])]
        # Um lançamento antigo pode não identificar o título. Nesse caso só uma
        # promessa geral e inequívoca pode receber o valor.
        portions = payment.get("allocations") or [{"amount": payment.get("amount")}]
        for part in portions:
            title = part.get("receivable_id")
            matches = [r for r in open_rows if not title or not r["titles"] or title in r["titles"]]
            if len(matches) != 1:
                for row in matches:
                    row["review"] = True
                continue
            row = matches[0]
            if not part.get("amount") or (not title and row["titles"]):
                row["review"] = True
                continue
            credit = min(money(part["amount"]), row["amount"] - row["paid"])
            if credit > 0:
                row["paid"] += credit
                if day <= row["due"]:
                    row["on_time"] += credit

    for rows in groups.values():
        for row in rows:
            amount, paid = row["amount"], row["paid"]
            remaining = amount - paid
            overdue = today > row["due"] and remaining > 0
            replaced = row["replaced_at"] is not None and remaining > 0
            if amount <= 0:
                status = "review"
            elif remaining == 0:
                status = "kept" if paid == row["on_time"] else "late"
            elif paid > 0:
                status = "partial"
            else:
                status = "broken" if overdue else "pending"
            results[row["id"]] = {
                "promise_status": status, "promise_paid": str(paid),
                "promise_remaining": str(remaining) if amount > 0 else None,
                "promise_overdue": overdue and not replaced, "promise_review": row["review"],
                "promise_replaced": replaced,
            }
    return results
