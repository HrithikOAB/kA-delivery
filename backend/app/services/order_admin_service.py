"""Admin order operations: rich detail, candidate riders, and assignment.

Assignment reuses the existing dispatch engine (batches + offers) rather than
inventing a new mechanism:
- **Internal (KA)**: offer the order to the chosen approved rider; the rider
  accepts in-app through the normal offer flow (``dispatch_service.create_offer``
  / ``accept_offer``).
- **External (Zomato/Swiggy/other)**: record the handoff on the order, close any
  internal batch/offers, and let ops track status manually.

The "one rider, one mess at a time" rule is enforced here: a rider carrying an
active order from a *different* mess cannot be offered a new one. Same-mess
orders are allowed (batching).
"""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.base import utcnow
from app.models.delivery import Delivery, DeliveryBatch, DeliveryOffer
from app.models.enums import (
    ACTIVE_ORDER_STATUSES,
    BatchStatus,
    DeliveryStatus,
    OfferStatus,
    OrderStatus,
    UserRole,
)
from app.models.mess import Mess
from app.models.order import Order
from app.models.tracking import AuditEvent
from app.models.user import RiderProfile, User
from app.schemas.external_order import ExternalOrder, to_cents
from app.services import (
    audit_service,
    dispatch_service,
    external_order_client,
    order_hydration_service,
    location_service,
    notification_service,
    presence_service,
    state_machine,
)
from app.services.eta_service import haversine_km
from app.services.external_order_client import ExternalOrderError
from app.services.state_machine import InvalidTransition
from app.services.ws_manager import manager


# --- Helpers --------------------------------------------------------------

def _delivery_for(db: Session, order_id: int) -> Delivery | None:
    return db.execute(
        select(Delivery).where(Delivery.order_id == order_id)
    ).scalar_one_or_none()


def _rider_active_order(db: Session, rider_id: int) -> tuple[int, int] | None:
    """Return (order_id, mess_id) of the rider's most recent active order, if any."""
    row = db.execute(
        select(Order.id, Order.mess_id)
        .join(Delivery, Delivery.order_id == Order.id)
        .where(
            Delivery.rider_id == rider_id,
            Order.status.in_(list(ACTIVE_ORDER_STATUSES)),
        )
        .order_by(Order.id.desc())
        .limit(1)
    ).first()
    return (row[0], row[1]) if row else None


# --- Order detail ---------------------------------------------------------

def build_order_detail(db: Session, order: Order) -> dict:
    """Assemble the full admin order-detail payload (see ``OrderDetailOut``).

    For partner-registered orders the content (mess, customer, items, money) is
    read live from the external order API; our own delivery state (assignment,
    timeline) always comes from the DB.
    """
    mess = db.get(Mess, order.mess_id) if order.mess_id is not None else None
    customer = db.get(User, order.customer_id) if order.customer_id is not None else None
    delivery = _delivery_for(db, order.id)
    batch = db.get(DeliveryBatch, delivery.batch_id) if delivery else None
    rider = db.get(User, delivery.rider_id) if delivery and delivery.rider_id else None

    offer_pending = False
    offered_rider_id: int | None = None
    if batch is not None and batch.rider_id is None:
        open_offer = db.execute(
            select(DeliveryOffer).where(
                DeliveryOffer.batch_id == batch.id,
                DeliveryOffer.status == OfferStatus.sent,
            )
        ).scalars().first()
        if open_offer is not None:
            offer_pending = True
            offered_rider_id = open_offer.rider_id

    from app.services import stuck_delivery_service

    seen = stuck_delivery_service.partner_last_seen(db, rider.id) if rider else None
    on_hold = stuck_delivery_service.is_on_hold(delivery)
    held_id = stuck_delivery_service.held_rider_id(db, delivery) if on_hold else None
    held_rider = db.get(User, held_id) if held_id else None
    assignment = {
        "partner_last_seen_at": seen,
        "partner_silent_minutes": max(0, int((utcnow() - seen).total_seconds() // 60)) if seen else None,
        "on_hold": on_hold,
        "held_from_rider_name": held_rider.full_name if held_rider else None,
        "rider_id": rider.id if rider else None,
        "rider_name": rider.full_name if rider else None,
        "rider_phone": rider.phone if rider else None,
        "delivery_status": delivery.status.value if delivery else None,
        "batch_status": batch.status.value if batch else None,
        "offer_pending": offer_pending,
        "offered_rider_id": offered_rider_id,
    }

    payload = {
        "order_id": order.id,
        "external_order_ref": order.external_order_ref,
        "external_order_status": order.external_order_status,
        "external_error": None,
        "is_test": order.is_test,
        "status": order.status.value,
        "mess_name": mess.name if mess else None,
        "customer_name": customer.full_name if customer else None,
        "rider_name": rider.full_name if rider else None,
        "delivery_status": delivery.status.value if delivery else None,
        "total_cents": order.total_cents,
        "created_at": order.created_at,
        "placed_at": order.placed_at.isoformat() if order.placed_at else None,
        "fulfillment_type": order.fulfillment_type,
        "external_provider": order.external_provider,
        "dropoff_text": order.address_text,
        "subtotal_cents": order.subtotal_cents,
        "delivery_fee_cents": order.delivery_fee_cents,
        "tax_cents": order.tax_cents,
        "payment_status": order.payment_status.value,
        "payment_method": order.payment_method,
        "external_reference": order.external_reference,
        "external_note": order.external_note,
        "external_status": order.external_status,
        "external_rider": _external_rider_payload(order),
        "source": order.source,
        "mess": (
            {
                "mess_id": mess.id,
                "name": mess.name,
                "address_text": mess.address_text,
                "lat": mess.lat,
                "lng": mess.lng,
                "contact_phone": mess.contact_phone or "",
            }
            if mess
            else None
        ),
        "customer": (
            {
                "name": customer.full_name if customer else "",
                "phone": order.customer_phone or (customer.phone if customer else None),
                "dropoff_text": order.address_text or "",
                "dropoff_lat": order.address_lat,
                "dropoff_lng": order.address_lng,
                "note": order.customer_note or "",
            }
            if customer or order.address_text
            else None
        ),
        "items": [
            {
                "name": it.name_snapshot,
                "unit_price_cents": it.unit_price_cents,
                "quantity": it.quantity,
                "line_total_cents": it.line_total_cents,
            }
            for it in order.items
        ],
        "assignment": assignment,
        "timeline": audit_service.for_order(db, order.id),
        # issues are attached by the route (reuses its existing query).
    }

    if order.external_order_ref:
        try:
            ext = external_order_client.fetch_order(order.external_order_ref)
        except ExternalOrderError as exc:
            payload["external_error"] = str(exc)
        else:
            _remember_external_status(db, order, ext)
            payload.update(_external_detail_fields(ext))
            payload["external_order_status"] = order.external_order_status
            # The platform often omits drop coordinates; use our geocoded ones.
            cust = payload.get("customer") or {}
            if cust.get("dropoff_lat") is None and order.address_lat is not None:
                cust["dropoff_lat"], cust["dropoff_lng"] = order.address_lat, order.address_lng
            if mess is not None:
                payload["mess"]["mess_id"] = mess.id
    return payload


def _external_rider_payload(order: Order) -> dict | None:
    if order.fulfillment_type != "external":
        return None
    return {
        "name": order.external_rider_name,
        "phone": order.external_rider_phone,
        "vehicle_type": order.external_vehicle_type,
        "vehicle_number": order.external_vehicle_number,
        "tracking_url": order.external_tracking_url,
    }


def _remember_external_status(db: Session, order: Order, ext: ExternalOrder) -> None:
    status = ext.order_details.order_status
    if status and status != order.external_order_status:
        order.external_order_status = status
        db.commit()


def _external_detail_fields(ext: ExternalOrder) -> dict:
    """Order content as the external platform reports it right now."""
    c, m, d = ext.customer_details, ext.mess_details, ext.order_details
    subtotal = to_cents(d.item_total)
    delivery_fee = to_cents(d.delivery_charge)
    total = to_cents(d.grand_total)
    return {
        "mess_name": m.name.strip() or None,
        "customer_name": c.name.strip() or None,
        "total_cents": total,
        "subtotal_cents": subtotal,
        "delivery_fee_cents": delivery_fee,
        "tax_cents": max(total - subtotal - delivery_fee, 0),
        "amount_to_collect_cents": to_cents(d.amount_to_collect),
        "currency": d.currency,
        "payment_status": d.payment_status or "",
        "payment_method": d.payment_method or "",
        "placed_at": d.placed_at,
        "dropoff_text": c.address.strip() or None,
        "mess": {
            "mess_id": None,
            "name": m.name.strip(),
            "address_text": m.address.strip(),
            "lat": m.location.latitude,
            "lng": m.location.longitude,
            "contact_phone": m.contact_number or "",
        },
        "customer": {
            "name": c.name.strip(),
            "phone": c.contact_number,
            "dropoff_text": c.address.strip(),
            "dropoff_lat": c.location.latitude,
            "dropoff_lng": c.location.longitude,
            "note": c.instruction.strip(),
        },
        "items": [
            {
                "name": it.name.strip(),
                "unit_price_cents": to_cents(it.price),
                "quantity": it.quantity,
                "line_total_cents": to_cents(it.price) * it.quantity,
                "food_type": it.food_type,
            }
            for it in d.order_items
        ],
    }


# --- Candidate riders -----------------------------------------------------

def _pickup_point(db: Session, order: Order) -> tuple[float, float] | None:
    mess = db.get(Mess, order.mess_id) if order.mess_id is not None else None
    if mess is not None:
        return mess.lat, mess.lng
    if not order.external_order_ref:
        return None
    loc = order_hydration_service.fetch_or_http_error(order).mess_details.location
    if loc.latitude is None or loc.longitude is None:
        return None
    return loc.latitude, loc.longitude


def _same_mess(
    db: Session, order: Order, other_mess_id: int | None, pickup: tuple[float, float]
) -> bool:
    if order.mess_id is not None:
        return other_mess_id == order.mess_id
    other = db.get(Mess, other_mess_id) if other_mess_id is not None else None
    return other is not None and (
        abs(other.lat - pickup[0]) <= order_hydration_service.COORD_EPS
        and abs(other.lng - pickup[1]) <= order_hydration_service.COORD_EPS
    )


def candidate_riders(db: Session, order: Order) -> list[dict]:
    """Approved, online riders ranked by distance to the order's mess.

    A rider carrying an active order from a *different* mess is still returned
    but flagged ``available=False`` so the UI can block the assignment.

    Before assignment a partner-registered order has no cached mess, so the
    pickup point is read live from the external order API (nothing is stored).
    """
    pickup = _pickup_point(db, order)
    if pickup is None:
        return []
    pickup_lat, pickup_lng = pickup

    # Take stale (force-closed) riders offline first so the list is genuine.
    presence_service.sweep_stale_online(db)
    profiles = db.execute(
        select(RiderProfile).where(RiderProfile.is_online.is_(True))
    ).scalars().all()

    out: list[dict] = []
    for profile in profiles:
        if not profile.is_approved:
            continue
        user = db.get(User, profile.user_id)
        if user is None or not user.is_active or not user.has_role(UserRole.rider):
            continue

        if profile.last_lat is not None and profile.last_lng is not None:
            distance = round(
                haversine_km(profile.last_lat, profile.last_lng, pickup_lat, pickup_lng), 2
            )
        else:
            distance = None

        active = _rider_active_order(db, profile.user_id)
        active_order_id = active[0] if active else None
        active_mess_id = active[1] if active else None
        available = active is None or _same_mess(db, order, active_mess_id, pickup)
        reason = None if available else "On another mess's order"

        latest = location_service.latest_location(db, profile.user_id)
        out.append(
            {
                "rider_id": profile.user_id,
                "full_name": user.full_name,
                "phone": user.phone,
                "is_online": profile.is_online,
                "rating": round(float(profile.rating), 2) if profile.rating is not None else None,
                "vehicle_type": profile.vehicle_type,
                "distance_km": distance,
                "location_is_stale": (
                    location_service.is_stale(latest) if latest else True
                ),
                "active_order_id": active_order_id,
                "active_mess_id": active_mess_id,
                "available": available,
                "unavailable_reason": reason,
            }
        )

    # Nearest first; unknown distance sorts last.
    out.sort(key=lambda r: (r["distance_km"] is None, r["distance_km"] or 0.0))
    return out


# --- Assignment -----------------------------------------------------------

def offer_order_to_rider(
    db: Session,
    order: Order,
    rider: User,
    *,
    actor_user_id: int,
    audit_action: str,
) -> DeliveryBatch:
    """Offer an order's delivery to a specific rider (shared by admin + test tool).

    Advances the order through the kitchen pipeline to ``ready`` if needed so a
    batch exists, guards against yanking another rider's live offer, then creates
    the offer. The rider accepts through the normal ``/rider/offers`` flow.
    """
    if rider.rider_profile is None or not rider.rider_profile.is_approved:
        raise HTTPException(status_code=400, detail="Choose an approved partner")

    try:
        while order.status in (
            OrderStatus.placed,
            OrderStatus.accepted,
            OrderStatus.preparing,
        ):
            nxt = {
                OrderStatus.placed: OrderStatus.accepted,
                OrderStatus.accepted: OrderStatus.preparing,
                OrderStatus.preparing: OrderStatus.ready,
            }[order.status]
            state_machine.transition_order(db, order, nxt, actor_user_id=actor_user_id)
    except InvalidTransition as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    batch = dispatch_service.ensure_batch_for_ready_order(db, order)
    if batch.rider_id is not None and batch.rider_id != rider.id:
        raise HTTPException(
            status_code=409, detail="Delivery is already assigned to another partner"
        )

    # Exclusive-offer policy: do not yank a live offer from a different partner.
    if any(
        off.status == OfferStatus.sent and off.rider_id != rider.id
        for off in batch.offers
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                "This delivery is already offered to another partner. Wait for "
                "them to respond, or cancel that offer first."
            ),
        )

    # Clear any prior open offers for this batch, then offer to the chosen rider.
    for off in list(batch.offers):
        if off.status == OfferStatus.sent:
            off.status = OfferStatus.expired
            off.responded_at = utcnow()
    dispatch_service.create_offer(db, batch, rider)
    audit_service.record(
        db,
        actor_user_id=actor_user_id,
        action=audit_action,
        target_type="order",
        target_id=order.id,
        order_id=order.id,
        detail=f"offered to rider {rider.id}",
    )
    return batch


def _hydrate_for_dispatch(db: Session, order: Order) -> None:
    """Cache external order content (mess, customer, drop-off) before dispatch."""
    order_hydration_service.hydrate_from_external(db, order)
    if order.mess_id is None:
        raise HTTPException(status_code=409, detail="Order has no pickup mess; cannot dispatch")


def assign_internal(db: Session, order: Order, admin: User, rider_id: int) -> Order:
    """Offer the order to an in-platform (KA) rider, enforcing the mess rule."""
    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")

    rider = db.get(User, rider_id)
    if rider is None or rider.rider_profile is None or not rider.rider_profile.is_approved:
        raise HTTPException(status_code=400, detail="Choose an approved partner")

    _hydrate_for_dispatch(db, order)

    active = _rider_active_order(db, rider_id)
    if active is not None and active[1] != order.mess_id:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Partner is already delivering order #{active[0]} from another "
                "mess. A partner can only carry orders from one mess at a time."
            ),
        )

    if order.fulfillment_type == "external":
        if order.external_status in ("picked_up", "delivered"):
            raise HTTPException(
                status_code=409,
                detail="The external courier has already picked up this order; it cannot be re-routed.",
            )
        # void_internal_dispatch() cancelled the earlier delivery row; revive it
        # into a fresh open batch so the offer is not made on a dead batch.
        previous = _delivery_for(db, order.id)
        if previous is not None and previous.status == DeliveryStatus.cancelled:
            previous.status = DeliveryStatus.pending
            dispatch_service.release_delivery_to_dispatch(db, previous)
        if order.status in (OrderStatus.assigned, OrderStatus.out_for_delivery, OrderStatus.picked_up):
            _force_order_status(db, order, OrderStatus.ready, admin.id, "rerouted-to-ka")

    order.fulfillment_type = "internal"
    # Clear any prior external handoff if the order is being re-routed to KA.
    order.external_provider = None
    order.external_status = None
    order.external_reference = None
    order.external_note = None
    order.external_assigned_at = None
    _clear_external_rider(order)

    offer_order_to_rider(
        db, order, rider, actor_user_id=admin.id, audit_action="order_assigned"
    )
    if not order.is_test:
        notification_service.notify(
            rider.id,
            "New delivery offer",
            f"Order #{order.id} is available for you to accept.",
            {"order_id": order.id, "type": "delivery_offer"},
        )
    db.commit()
    manager.publish(order.id)
    db.refresh(order)
    return order


def cancel_internal_assignment(db: Session, order: Order, admin: User) -> Order:
    """Admin cancels a KA partner offer/assignment and reopens the order.

    Allowed while the offer is pending or the partner has accepted but NOT yet
    picked up; once picked up the assignment is locked. The delivery is returned
    to the dispatch pool so another partner can be offered.
    """
    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")

    delivery = _delivery_for(db, order.id)
    if delivery is None or delivery.status in (
        DeliveryStatus.cancelled,
        DeliveryStatus.delivered,
    ):
        raise HTTPException(status_code=409, detail="No active KA partner assignment to cancel")
    if delivery.status in (DeliveryStatus.picked_up, DeliveryStatus.delivering):
        raise HTTPException(
            status_code=409,
            detail="Partner has already picked up this order; it can no longer be cancelled.",
        )

    old_batch = db.get(DeliveryBatch, delivery.batch_id)
    if old_batch is not None:
        for off in old_batch.offers:
            if off.status == OfferStatus.sent:
                off.status = OfferStatus.expired
                off.responded_at = utcnow()

    # Return this stop to the dispatch pool (fresh open batch, rider cleared,
    # order back to `ready`); leaves any sibling stops in the old batch untouched.
    dispatch_service.release_delivery_to_dispatch(db, delivery)
    if old_batch is not None:
        dispatch_service.close_empty_batch(db, old_batch)

    audit_service.record(
        db,
        actor_user_id=admin.id,
        action="order_assignment_cancelled",
        target_type="order",
        target_id=order.id,
        order_id=order.id,
        detail="admin cancelled KA assignment",
    )
    db.commit()
    manager.publish(order.id)
    db.refresh(order)
    return order


def void_internal_dispatch(db: Session, order: Order) -> None:
    """Cancel any internal batch/delivery/open offers for an order."""
    delivery = _delivery_for(db, order.id)
    if delivery is None:
        return
    if delivery.status not in (DeliveryStatus.delivered, DeliveryStatus.cancelled):
        delivery.status = DeliveryStatus.cancelled
    delivery.rider_id = None
    batch = db.get(DeliveryBatch, delivery.batch_id)
    if batch is not None:
        batch.status = BatchStatus.cancelled
        batch.rider_id = None
        for off in batch.offers:
            if off.status == OfferStatus.sent:
                off.status = OfferStatus.expired
                off.responded_at = utcnow()


EXTERNAL_RIDER_FIELDS = (
    "rider_name",
    "rider_phone",
    "vehicle_type",
    "vehicle_number",
    "tracking_url",
)


def _clear_external_rider(order: Order) -> None:
    order.external_rider_name = None
    order.external_rider_phone = None
    order.external_vehicle_type = None
    order.external_vehicle_number = None
    order.external_tracking_url = None


def _force_order_status(
    db: Session, order: Order, to: OrderStatus, actor_user_id: int | None, detail: str
) -> None:
    """Set an order status outside the KA state machine (external couriers), audited."""
    if order.status == to:
        return
    db.add(
        AuditEvent(
            order_id=order.id,
            actor_user_id=actor_user_id,
            event_type="order_status",
            from_state=order.status.value,
            to_state=to.value,
            detail=detail,
        )
    )
    order.status = to


# Order status the consumer sees for each manually-tracked external status.
_EXTERNAL_TO_ORDER_STATUS = {
    "assigned": OrderStatus.assigned,
    "picked_up": OrderStatus.out_for_delivery,
}


def assign_external(
    db: Session,
    order: Order,
    admin: User,
    provider: str,
    reference: str | None,
    note: str | None,
    rider: dict | None = None,
) -> Order:
    """Record that the order is fulfilled by an external platform and close KA dispatch.

    ``rider`` carries the courier's details as entered by ops (name, phone,
    vehicle type/number, tracking link). They are what the ordering platform's
    consumer app shows via ``/partner/tracking``. Calling again updates the
    details without resetting the courier's progress.
    """
    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")

    delivery = _delivery_for(db, order.id)
    if delivery is not None and delivery.status in (
        DeliveryStatus.picked_up,
        DeliveryStatus.delivering,
    ):
        raise HTTPException(
            status_code=409,
            detail="A KA partner has already picked up this order; it cannot be handed to an external courier.",
        )

    already_external = order.fulfillment_type == "external" and order.external_status not in (
        None,
        "cancelled",
    )
    ka_rider_id = delivery.rider_id if delivery is not None else None
    void_internal_dispatch(db, order)
    if ka_rider_id is not None and not order.is_test:
        notification_service.notify(
            ka_rider_id,
            "Delivery reassigned",
            f"Order #{order.id} has been reassigned and is no longer yours.",
            {"order_id": order.id, "type": "order_unassigned"},
        )

    order.fulfillment_type = "external"
    order.external_provider = provider
    order.external_reference = (reference or "").strip() or None
    order.external_note = (note or "").strip() or None

    def clean(key: str) -> str | None:
        value = (rider or {}).get(key)
        return (str(value).strip() or None) if value is not None else None

    order.external_rider_name = clean("rider_name")
    order.external_rider_phone = clean("rider_phone")
    order.external_vehicle_type = clean("vehicle_type")
    order.external_vehicle_number = (
        clean("vehicle_number").upper() if clean("vehicle_number") else None
    )
    order.external_tracking_url = clean("tracking_url")

    if not already_external:
        order.external_status = "assigned"
        order.external_assigned_at = utcnow()
        _force_order_status(
            db, order, OrderStatus.assigned, admin.id, f"external:{provider}"
        )

    audit_service.record(
        db,
        actor_user_id=admin.id,
        action="order_external_updated" if already_external else "order_external_assigned",
        target_type="order",
        target_id=order.id,
        order_id=order.id,
        detail=(
            f"provider={provider} ref={order.external_reference or '-'} "
            f"rider={order.external_rider_name or '-'} vehicle={order.external_vehicle_number or '-'}"
        ),
    )
    if not already_external and not order.is_test and order.customer_id is not None:
        notification_service.notify(
            order.customer_id,
            "Delivery arranged",
            f"Order #{order.id} will be delivered via {provider.title()}.",
            {"order_id": order.id, "type": "external_delivery"},
        )
    db.commit()
    manager.publish(order.id)
    db.refresh(order)
    return order


def update_external_status(db: Session, order: Order, admin: User, status: str) -> Order:
    """Advance the manually-tracked status of an externally-fulfilled order."""
    if order.fulfillment_type != "external":
        raise HTTPException(status_code=409, detail="Order is not externally fulfilled")

    if order.status in (OrderStatus.delivered, OrderStatus.cancelled):
        raise HTTPException(status_code=409, detail=f"Order already {order.status.value}")

    order.external_status = status
    detail = f"external:{order.external_provider}"
    # External couriers bypass the internal state machine; mirror their
    # progress onto the order so the ordering platform sees the right status.
    if status == "delivered":
        _force_order_status(db, order, OrderStatus.delivered, admin.id, detail)
        order.delivered_at = utcnow()
    elif status == "cancelled":
        _force_order_status(db, order, OrderStatus.cancelled, admin.id, f"{detail} cancelled")
        order.cancelled_reason = f"external:{order.external_provider} cancelled"
    else:
        _force_order_status(db, order, _EXTERNAL_TO_ORDER_STATUS[status], admin.id, detail)

    audit_service.record(
        db,
        actor_user_id=admin.id,
        action="order_external_status",
        target_type="order",
        target_id=order.id,
        order_id=order.id,
        detail=f"status={status}",
    )
    db.commit()
    manager.publish(order.id)
    db.refresh(order)
    return order
