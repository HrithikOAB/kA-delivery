"""Dashboard analytics for the admin panel, computed from real orders and
deliveries. Days and hours are in the business timezone (Asia/Kolkata)."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.delivery import Delivery
from app.models.enums import DeliveryStatus, OrderStatus
from app.models.mess import Mess
from app.models.order import Order
from app.models.user import User
from app.services import shift_service


def _local(dt: datetime) -> datetime:
    """Stored timestamps are naive UTC; convert to business-local time."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(shift_service.tz())


def business_day_start_utc(now: datetime | None = None) -> datetime:
    """Midnight today in the business timezone, as naive UTC (DB format)."""
    local_now = _local(now or datetime.now(timezone.utc))
    midnight = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight.astimezone(timezone.utc).replace(tzinfo=None)


def analytics(db: Session, days: int = 14) -> dict:
    days = max(1, min(days, 90))
    today_start = business_day_start_utc()
    start = today_start - timedelta(days=days - 1)
    prev_start = start - timedelta(days=days)

    orders = db.execute(
        select(Order).where(Order.created_at >= prev_start, Order.is_test.is_(False))
    ).scalars().all()
    current = [o for o in orders if o.created_at >= start]
    previous = [o for o in orders if o.created_at < start]

    deliveries = {
        d.order_id: d
        for d in db.execute(
            select(Delivery).where(Delivery.order_id.in_([o.id for o in current] or [0]))
        ).scalars().all()
    }

    # --- Daily series ---------------------------------------------------
    labels = [(_local(start) + timedelta(days=i)).date() for i in range(days)]
    daily = {d: {"orders": 0, "delivered": 0, "cancelled": 0, "gmv_cents": 0, "_mins": []} for d in labels}
    hourly = [0] * 24
    status_mix: Counter[str] = Counter()
    fulfillment: Counter[str] = Counter()
    mess_counts: Counter[int] = Counter()
    rider_counts: Counter[int] = Counter()
    durations: list[float] = []

    for o in current:
        loc = _local(o.created_at)
        bucket = daily.get(loc.date())
        hourly[loc.hour] += 1
        status_mix[o.status.value] += 1
        fulfillment[(o.external_provider or "external") if o.fulfillment_type == "external" else "own_fleet"] += 1
        if o.mess_id:
            mess_counts[o.mess_id] += 1
        d = deliveries.get(o.id)
        if d and d.rider_id and d.status == DeliveryStatus.delivered:
            rider_counts[d.rider_id] += 1
        if bucket is None:
            continue
        bucket["orders"] += 1
        if o.status != OrderStatus.cancelled:
            bucket["gmv_cents"] += o.total_cents or 0
        if o.status == OrderStatus.cancelled:
            bucket["cancelled"] += 1
        if o.status == OrderStatus.delivered:
            bucket["delivered"] += 1
            if d and d.delivered_at:
                mins = (d.delivered_at - o.created_at).total_seconds() / 60
                if 0 < mins < 24 * 60:
                    bucket["_mins"].append(mins)
                    durations.append(mins)

    series = []
    for day in labels:
        b = daily[day]
        mins = b.pop("_mins")
        series.append({
            "date": day.isoformat(),
            **b,
            "avg_delivery_minutes": round(sum(mins) / len(mins), 1) if mins else None,
        })

    def totals(rows: list[Order]) -> dict:
        delivered = sum(1 for o in rows if o.status == OrderStatus.delivered)
        cancelled = sum(1 for o in rows if o.status == OrderStatus.cancelled)
        gmv = sum(o.total_cents or 0 for o in rows if o.status != OrderStatus.cancelled)
        n = len(rows)
        return {
            "orders": n,
            "delivered": delivered,
            "cancelled": cancelled,
            "gmv_cents": gmv,
            "avg_order_cents": round(gmv / max(1, n - cancelled)) if n else 0,
            "completion_rate": round(delivered / n * 100, 1) if n else None,
        }

    cur_totals = totals(current)
    cur_totals["avg_delivery_minutes"] = round(sum(durations) / len(durations), 1) if durations else None

    top_partners = []
    for rid, n in rider_counts.most_common(5):
        u = db.get(User, rid)
        if u is not None:
            top_partners.append({"rider_id": rid, "full_name": u.full_name, "deliveries": n})
    top_messes = []
    for mid, n in mess_counts.most_common(5):
        m = db.get(Mess, mid)
        if m is not None:
            top_messes.append({"mess_id": mid, "name": m.name, "orders": n})

    return {
        "days": days,
        "timezone": str(shift_service.tz()),
        "totals": cur_totals,
        "previous": totals(previous),
        "series": series,
        "hourly": hourly,
        "status_mix": [{"status": k, "count": v} for k, v in status_mix.most_common()],
        "fulfillment": [{"type": k, "count": v} for k, v in fulfillment.most_common()],
        "top_partners": top_partners,
        "top_messes": top_messes,
    }
