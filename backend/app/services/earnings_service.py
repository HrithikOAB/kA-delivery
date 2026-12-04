"""Rider earnings and payout reconciliation."""
from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.delivery import Delivery
from app.models.enums import DeliveryStatus, PayoutStatus
from app.schemas.delivery import (
    EarningLine,
    EarningsResponse,
    EarningsSummary,
)

DAY_SHORT = ["M", "T", "W", "T", "F", "S", "S"]

CASHOUT_FEE_CENTS = 500


def _start_of_day(d: datetime) -> datetime:
    return d.replace(hour=0, minute=0, second=0, microsecond=0)


def _start_of_week(d: datetime | None = None) -> datetime:
    d = _start_of_day(d or datetime.utcnow())
    diff = (d.weekday())  # Monday=0
    return d - timedelta(days=diff)


def _add_days(d: datetime, n: int) -> datetime:
    return d + timedelta(days=n)


def _deliveries_for_earnings(db: Session, rider_id: int) -> list[Delivery]:
    """All completed deliveries count toward rider earnings (matches history)."""
    return db.execute(
        select(Delivery)
        .where(
            Delivery.rider_id == rider_id,
            Delivery.status == DeliveryStatus.delivered,
        )
        .order_by(Delivery.delivered_at.desc())
    ).scalars().all()


def _in_range(d: Delivery, start: datetime, end: datetime) -> bool:
    if not d.delivered_at:
        return False
    return start <= d.delivered_at < end


def _line_total(d: Delivery) -> int:
    return d.earning_cents + d.tip_cents


def summary_for_rider(db: Session, rider_id: int) -> EarningsResponse:
    deliveries = _deliveries_for_earnings(db, rider_id)
    now = datetime.utcnow()
    today_start = _start_of_day(now)
    today_end = _add_days(today_start, 1)
    today = [d for d in deliveries if _in_range(d, today_start, today_end)]

    total = sum(_line_total(d) for d in deliveries)
    pending = sum(_line_total(d) for d in deliveries if d.payout_status == PayoutStatus.pending)
    paid = sum(_line_total(d) for d in deliveries if d.payout_status == PayoutStatus.paid)

    lines = [
        EarningLine(
            delivery_id=d.id,
            order_id=d.order_id,
            amount_cents=_line_total(d),
            payout_status=d.payout_status.value,
            delivered_at=d.delivered_at,
        )
        for d in deliveries
    ]

    return EarningsResponse(
        summary=EarningsSummary(
            total_deliveries=len(deliveries),
            total_earned_cents=total,
            today_deliveries=len(today),
            today_earned_cents=sum(_line_total(d) for d in today),
            pending_payout_cents=pending,
            paid_payout_cents=paid,
        ),
        lines=lines,
    )


def reconcile_batch_payout(db: Session, deliveries: list[Delivery]) -> int:
    """Mark a completed batch's deliveries as paid out and return the total.

    This is the diagram's final "reconcile payout" step; in production it would
    hand off to a real payout provider.
    """
    total = 0
    for d in deliveries:
        if d.status == DeliveryStatus.delivered:
            d.payout_status = PayoutStatus.paid
            total += d.earning_cents
    return total
