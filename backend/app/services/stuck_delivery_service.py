"""Deliveries stuck on a partner who went silent mid-trip.

A partner can lose their phone, battery or network after accepting (or even
picking up) an order. The trip then stays attached to them: the order never
moves, and when they come back days later they are still "busy" and get no new
offers. This module finds those trips and gives ops (and the background sweep)
ways to clear them:

* :func:`release` — take the trip off the partner and return it to the
  dispatch pool so another partner can be offered (admin "Take back").
* :func:`force_deliver` — the food did reach the customer but the app never
  confirmed it (admin "Mark delivered").
* :func:`clear_partner` — release every trip still attached to one partner.
* :func:`sweep` — the automatic rules, run by the background scheduler and
  whenever a partner goes online:

  - accepted, not picked up, partner silent ``stuck_release_unpicked_minutes``
    → released to the pool automatically;
  - picked up, partner silent ``stuck_alert_picked_minutes`` → an open
    ``stuck_delivery`` issue for ops (the food is with the partner, so nothing
    is reassigned automatically);
  - picked up, partner silent ``stuck_hard_limit_hours`` → the trip is taken off
    the partner and put **on hold** for ops (not re-offered: the food is gone).

"Silent" means no liveness signal (going online or posting a location) — the
same signal :mod:`presence_service` uses.
"""
from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.models.base import utcnow
from app.models.delivery import Delivery, DeliveryBatch, DeliveryOffer
from app.models.delivery_issue import DeliveryIssue
from app.models.enums import (
    BatchStatus,
    DeliveryIssueStatus,
    DeliveryStatus,
    OfferStatus,
    OrderStatus,
)
from app.models.mess import Mess
from app.models.order import Order
from app.models.tracking import AuditEvent
from app.models.user import User
from app.services import (
    audit_service,
    completion_service,
    dispatch_service,
    notification_service,
    payment_service,
    presence_service,
)
from app.services.order_labels import order_ref

STUCK_ISSUE_TYPE = "stuck_delivery"

UNPICKED = (DeliveryStatus.accepted, DeliveryStatus.en_route_to_mess)
PICKED = (DeliveryStatus.picked_up, DeliveryStatus.delivering)
ACTIVE = UNPICKED + PICKED


def thresholds() -> dict:
    return {
        "release_unpicked_minutes": settings.stuck_release_unpicked_minutes,
        "alert_picked_minutes": settings.stuck_alert_picked_minutes,
        "hard_limit_hours": settings.stuck_hard_limit_hours,
    }


# --- Lookups -----------------------------------------------------------------

def partner_last_seen(db: Session, rider_id: int | None) -> datetime | None:
    rider = db.get(User, rider_id) if rider_id else None
    if rider is None or rider.rider_profile is None:
        return None
    return presence_service.last_seen_at(db, rider.rider_profile)


def _silent_minutes(db: Session, delivery: Delivery, now: datetime) -> int:
    seen = partner_last_seen(db, delivery.rider_id) or delivery.updated_at or now
    return max(0, int((now - seen).total_seconds() // 60))


def _open_stuck_issue(db: Session, delivery_id: int) -> DeliveryIssue | None:
    return db.execute(
        select(DeliveryIssue)
        .where(
            DeliveryIssue.delivery_id == delivery_id,
            DeliveryIssue.issue_type == STUCK_ISSUE_TYPE,
            DeliveryIssue.status != DeliveryIssueStatus.resolved,
        )
        .order_by(DeliveryIssue.id.desc())
    ).scalars().first()


def held_rider_id(db: Session, delivery: Delivery) -> int | None:
    """The partner an on-hold trip was taken from (kept on its stuck issue)."""
    issue = _open_stuck_issue(db, delivery.id)
    return issue.rider_id if issue else None


def is_on_hold(delivery: Delivery | None) -> bool:
    """Picked up, but no longer attached to any partner (see :func:`_hold`)."""
    return delivery is not None and delivery.rider_id is None and delivery.status in PICKED


def _delivery_for_order(db: Session, order_id: int) -> Delivery | None:
    return db.execute(select(Delivery).where(Delivery.order_id == order_id)).scalar_one_or_none()


def list_stuck(db: Session, now: datetime | None = None) -> list[dict]:
    """Active or on-hold trips whose partner has been silent past the alert limits."""
    now = now or utcnow()
    rows = db.execute(select(Delivery).where(Delivery.status.in_(ACTIVE))).scalars().all()
    out: list[dict] = []
    for d in rows:
        on_hold = is_on_hold(d)
        if d.rider_id is None and not on_hold:
            continue  # back in the pool, waiting for an offer — not stuck on anyone
        rider_id = d.rider_id or held_rider_id(db, d)
        silent = _silent_minutes(db, d, now) if d.rider_id else None
        limit = (
            settings.stuck_release_unpicked_minutes
            if d.status in UNPICKED
            else settings.stuck_alert_picked_minutes
        )
        if not on_hold and (silent is None or silent < limit):
            continue
        order = db.get(Order, d.order_id)
        rider = db.get(User, rider_id) if rider_id else None
        seen = partner_last_seen(db, rider_id)
        out.append({
            "order_id": d.order_id,
            "order_ref": order_ref(order, d.order_id),
            "delivery_id": d.id,
            "delivery_status": d.status.value,
            "picked_up": d.status in PICKED,
            "on_hold": on_hold,
            "rider_id": rider_id,
            "rider_name": rider.full_name if rider else None,
            "rider_phone": rider.phone if rider else None,
            "partner_last_seen_at": seen,
            "partner_silent_minutes": (
                max(0, int((now - seen).total_seconds() // 60)) if seen else silent
            ),
        })
    out.sort(key=lambda r: -(r["partner_silent_minutes"] or 0))
    return out


# --- Actions -------------------------------------------------------------------

def _expire_open_offers(batch: DeliveryBatch | None) -> None:
    if batch is None:
        return
    for off in batch.offers:
        if off.status == OfferStatus.sent:
            off.status = OfferStatus.expired
            off.responded_at = utcnow()


def _resolve_stuck_issues(db: Session, delivery: Delivery, actor_id: int | None, note: str) -> None:
    for issue in db.execute(
        select(DeliveryIssue).where(
            DeliveryIssue.delivery_id == delivery.id,
            DeliveryIssue.issue_type == STUCK_ISSUE_TYPE,
            DeliveryIssue.status != DeliveryIssueStatus.resolved,
        )
    ).scalars():
        issue.status = DeliveryIssueStatus.resolved
        issue.admin_note = note
        issue.resolved_by_user_id = actor_id


def _ensure_stuck_issue(db: Session, delivery: Delivery, rider_id: int, note: str) -> DeliveryIssue:
    issue = _open_stuck_issue(db, delivery.id)
    if issue is None:
        issue = DeliveryIssue(
            delivery_id=delivery.id,
            order_id=delivery.order_id,
            rider_id=rider_id,
            issue_type=STUCK_ISSUE_TYPE,
            note=note,
        )
        db.add(issue)
    else:
        issue.note = note
    db.flush()
    return issue


def _notify_partner(rider_id: int | None, order: Order | None, body: str) -> None:
    if rider_id is None or order is None or order.is_test:
        return
    notification_service.notify(
        rider_id, "Delivery reassigned", body, {"order_id": order.id, "type": "order_unassigned"}
    )


def release(
    db: Session,
    delivery: Delivery,
    *,
    actor_id: int | None,
    reason: str,
    action: str = "delivery_released",
) -> None:
    """Take the trip off its partner (even after pickup) and return it to the pool."""
    if delivery.status not in ACTIVE:
        raise HTTPException(status_code=409, detail="This delivery is not in progress")
    rider_id = delivery.rider_id or held_rider_id(db, delivery)
    order = db.get(Order, delivery.order_id)
    old_batch = db.get(DeliveryBatch, delivery.batch_id)
    _expire_open_offers(old_batch)
    delivery.picked_up_at = None
    dispatch_service.release_delivery_to_dispatch(db, delivery)
    if rider_id is not None:
        # Don't hand the order straight back to the partner it was taken from.
        now = utcnow()
        db.add(DeliveryOffer(batch_id=delivery.batch_id, rider_id=rider_id, status=OfferStatus.rejected,
                             sent_at=now, expires_at=now, responded_at=now))
    if old_batch is not None and old_batch.id != delivery.batch_id:
        db.refresh(old_batch)
        if not old_batch.deliveries:
            old_batch.rider_id = None
            if old_batch.status != BatchStatus.completed:
                old_batch.status = BatchStatus.cancelled
    _resolve_stuck_issues(db, delivery, actor_id, f"Released to dispatch: {reason}")
    audit_service.record(
        db, actor_user_id=actor_id, action=action, target_type="order",
        target_id=delivery.order_id, order_id=delivery.order_id, delivery_id=delivery.id,
        reason=reason, detail=f"taken from partner {rider_id}" if rider_id else None,
    )
    _notify_partner(rider_id, order, f"Order {order_ref(order, delivery.order_id)} was reassigned by operations and is no longer yours.")
    db.flush()


def _hold(db: Session, delivery: Delivery, reason: str) -> None:
    """Detach a picked-up trip from a silent partner without re-offering it."""
    rider_id = delivery.rider_id
    batch = db.get(DeliveryBatch, delivery.batch_id)
    _ensure_stuck_issue(db, delivery, rider_id, reason)
    delivery.rider_id = None
    if batch is not None:
        _expire_open_offers(batch)
        batch.rider_id = None
        batch.status = BatchStatus.cancelled
    audit_service.record(
        db, actor_user_id=None, action="delivery_put_on_hold", target_type="order",
        target_id=delivery.order_id, order_id=delivery.order_id, delivery_id=delivery.id,
        reason=reason, detail=f"taken from partner {rider_id}",
    )
    order = db.get(Order, delivery.order_id)
    _notify_partner(rider_id, order, f"Order {order_ref(order, delivery.order_id)} was taken off your account after no activity. Contact operations.")
    db.flush()


def force_deliver(
    db: Session, order: Order, admin: User, reason: str, credit_partner: bool = True
) -> Delivery:
    """Ops confirms the food reached the customer although the app never did."""
    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")
    delivery = _delivery_for_order(db, order.id)
    if delivery is None or delivery.status not in ACTIVE:
        raise HTTPException(
            status_code=409, detail="No partner is on this order. Assign one or cancel the order instead."
        )
    rider_id = delivery.rider_id or held_rider_id(db, delivery)
    now = utcnow()
    for from_state, to_state, event in (
        (delivery.status.value, DeliveryStatus.delivered.value, "delivery_status"),
        (order.status.value, OrderStatus.delivered.value, "order_status"),
    ):
        db.add(AuditEvent(
            order_id=order.id, delivery_id=delivery.id, actor_user_id=admin.id,
            event_type=event, from_state=from_state, to_state=to_state,
            detail=f"admin marked delivered: {reason}",
        ))
    delivery.status = DeliveryStatus.delivered
    order.status = OrderStatus.delivered
    delivery.picked_up_at = delivery.picked_up_at or now
    delivery.delivered_at = now
    delivery.rider_id = rider_id if credit_partner else None
    mess = db.get(Mess, order.mess_id) if order.mess_id is not None else None
    customer = db.get(User, order.customer_id) if order.customer_id is not None else None
    completion_service.capture_completion_metrics(delivery, order, mess, customer)
    if not order.is_test:
        payment_service.capture_on_delivery(order)

    batch = db.get(DeliveryBatch, delivery.batch_id)
    if batch is not None and batch.status != BatchStatus.cancelled:
        dispatch_service.finalize_batch_if_done(db, batch)
        dispatch_service.release_remaining_stops_after_completion(db, batch)

    _resolve_stuck_issues(db, delivery, admin.id, f"Marked delivered by ops: {reason}")
    audit_service.record(
        db, actor_user_id=admin.id, action="order_force_delivered", target_type="order",
        target_id=order.id, order_id=order.id, delivery_id=delivery.id, reason=reason,
        detail=f"partner {rider_id} {'credited' if credit_partner else 'not credited'}",
    )
    if not order.is_test:
        notification_service.notify(
            order.customer_id, "Delivered", f"Order #{order.id} has been delivered. Enjoy!",
            {"order_id": order.id, "type": "order_status"},
        )
    db.flush()
    return delivery


def release_order(db: Session, order: Order, admin: User, reason: str) -> Delivery:
    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")
    delivery = _delivery_for_order(db, order.id)
    if delivery is None or delivery.status not in ACTIVE or (delivery.rider_id is None and not is_on_hold(delivery)):
        raise HTTPException(status_code=409, detail="No partner is on this order")
    release(db, delivery, actor_id=admin.id, reason=reason)
    return delivery


def clear_partner(db: Session, rider: User, admin: User, reason: str) -> list[int]:
    """Release every trip still attached to this partner. Returns the order ids."""
    deliveries = db.execute(
        select(Delivery).where(Delivery.rider_id == rider.id, Delivery.status.in_(ACTIVE))
    ).scalars().all()
    for d in deliveries:
        release(db, d, actor_id=admin.id, reason=reason, action="partner_trip_cleared")
    # Batches left pointing at the partner without any pending stop.
    for batch in db.execute(
        select(DeliveryBatch).where(
            DeliveryBatch.rider_id == rider.id,
            DeliveryBatch.status.in_([BatchStatus.open, BatchStatus.offered, BatchStatus.assigned, BatchStatus.picked_up]),
        )
    ).scalars():
        if not any(x.status in ACTIVE for x in batch.deliveries):
            batch.rider_id = None
            batch.status = BatchStatus.completed if batch.deliveries else BatchStatus.cancelled
    db.flush()
    return [d.order_id for d in deliveries]


def active_trip_for_partner(db: Session, rider_id: int, now: datetime | None = None) -> list[dict]:
    now = now or utcnow()
    out = []
    for d in db.execute(
        select(Delivery).where(Delivery.rider_id == rider_id, Delivery.status.in_(ACTIVE))
    ).scalars():
        order = db.get(Order, d.order_id)
        out.append({
            "order_id": d.order_id,
            "order_ref": order_ref(order, d.order_id),
            "delivery_status": d.status.value,
            "partner_silent_minutes": _silent_minutes(db, d, now),
        })
    return out


# --- Automatic rules -------------------------------------------------------------

def sweep(db: Session, now: datetime | None = None) -> dict:
    """Apply the automatic rules (see module docstring). Caller commits."""
    now = now or utcnow()
    stats = {"released": 0, "alerted": 0, "held": 0}
    hard_minutes = settings.stuck_hard_limit_hours * 60
    rows = db.execute(
        select(Delivery).where(Delivery.status.in_(ACTIVE), Delivery.rider_id.is_not(None))
    ).scalars().all()
    for d in rows:
        silent = _silent_minutes(db, d, now)
        label = f"No partner activity for {_duration(silent)}"
        if d.status in UNPICKED:
            if silent >= settings.stuck_release_unpicked_minutes:
                release(db, d, actor_id=None, reason=f"auto: {label}", action="delivery_auto_released")
                stats["released"] += 1
        elif silent >= hard_minutes:
            _hold(db, d, f"{label}. Taken off the partner and on hold — mark delivered, reassign or cancel.")
            stats["held"] += 1
        elif silent >= settings.stuck_alert_picked_minutes:
            if _open_stuck_issue(db, d.id) is None:
                stats["alerted"] += 1
            _ensure_stuck_issue(db, d, d.rider_id, f"Picked up, then {label.lower()}.")
    return stats


def _duration(minutes: int) -> str:
    if minutes >= 2 * 24 * 60:
        return f"{minutes // (24 * 60)} days"
    if minutes >= 120:
        return f"{minutes // 60} hours"
    return f"{minutes} minutes"


__all__ = [
    "STUCK_ISSUE_TYPE", "thresholds", "list_stuck", "release", "release_order", "force_deliver",
    "clear_partner", "active_trip_for_partner", "sweep", "is_on_hold", "held_rider_id",
    "partner_last_seen",
]
