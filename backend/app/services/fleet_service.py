"""Live fleet view for the admin map: every partner's position, state and
current orders (pickup + all drop-offs), from real tracking data only."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.delivery import Delivery, DeliveryBatch, DeliveryOffer
from app.models.enums import ApprovalStatus, DeliveryStatus, OfferStatus
from app.models.mess import Mess
from app.models.order import Order
from app.models.user import RiderProfile, User
from app.services import location_service, presence_service, shift_service
from app.services.order_labels import order_ref

_ACTIVE = (
    DeliveryStatus.accepted,
    DeliveryStatus.en_route_to_mess,
    DeliveryStatus.picked_up,
    DeliveryStatus.delivering,
)


def _order_payload(db: Session, delivery: Delivery, order: Order, state: str) -> dict:
    mess = db.get(Mess, order.mess_id) if order.mess_id else None
    customer = db.get(User, order.customer_id) if order.customer_id else None
    return {
        "order_id": order.id,
        "order_ref": order_ref(order),
        "order_status": order.status.value,
        "delivery_status": state,
        "sequence": delivery.sequence,
        "picked_up": delivery.status in (DeliveryStatus.picked_up, DeliveryStatus.delivering),
        "pickup": {
            "name": mess.name if mess else "",
            "address": mess.address_text if mess else "",
            "phone": (mess.contact_phone if mess else "") or "",
            "lat": mess.lat if mess else None,
            "lng": mess.lng if mess else None,
        },
        "dropoff": {
            "customer_name": customer.full_name if customer else "",
            "phone": order.customer_phone or (customer.phone if customer else None),
            "address": order.address_text or "",
            "note": order.customer_note or "",
            "lat": order.address_lat,
            "lng": order.address_lng,
        },
    }


def live_fleet(db: Session, include_offline: bool = False) -> dict:
    presence_service.sweep_stale_online(db)
    rows = db.execute(
        select(RiderProfile, User)
        .join(User, User.id == RiderProfile.user_id)
        .where(
            User.deleted_at.is_(None),
            User.is_active.is_(True),
            RiderProfile.approval_status == ApprovalStatus.approved,
        )
    ).all()

    partners = []
    counts = {"online": 0, "on_delivery": 0, "idle": 0, "offline": 0}
    for profile, user in rows:
        deliveries = db.execute(
            select(Delivery)
            .where(Delivery.rider_id == user.id, Delivery.status.in_(_ACTIVE))
            .order_by(Delivery.batch_id, Delivery.sequence)
        ).scalars().all()
        orders = []
        for d in deliveries:
            o = db.get(Order, d.order_id)
            if o is not None:
                orders.append(_order_payload(db, d, o, d.status.value))
        # Deliveries offered to this partner and awaiting their answer.
        offers = db.execute(
            select(DeliveryOffer).where(DeliveryOffer.rider_id == user.id, DeliveryOffer.status == OfferStatus.sent)
        ).scalars().all()
        for off in offers:
            batch = db.get(DeliveryBatch, off.batch_id)
            for d in (batch.deliveries if batch else []):
                o = db.get(Order, d.order_id)
                if o is not None and d.rider_id is None:
                    orders.append(_order_payload(db, d, o, "offered"))

        loc = location_service.latest_location(db, user.id)
        location = None
        if loc is not None:
            location = {
                "lat": loc.lat,
                "lng": loc.lng,
                "heading": loc.heading,
                "speed": loc.speed,
                "accuracy": loc.accuracy,
                "updated_at": loc.server_timestamp,
                "is_stale": location_service.is_stale(loc),
                "age_seconds": location_service.age_seconds(loc),
            }

        working = [o for o in orders if o["delivery_status"] != "offered"]
        if working:
            state = "on_delivery"
        elif profile.is_online:
            state = "idle"
        else:
            state = "offline"
        if profile.is_online:
            counts["online"] += 1
        counts[state] += 1
        if state == "offline" and not include_offline:
            continue

        window = shift_service.rider_current_window(db, user.id)
        partners.append({
            "rider_id": user.id,
            "full_name": user.full_name,
            "phone": user.phone,
            "partner_code": profile.partner_code,
            "vehicle_type": profile.vehicle_type,
            "vehicle_number": profile.vehicle_number,
            "is_online": profile.is_online,
            "state": state,
            "shift_label": f"{window.slot.name} ({shift_service.format_label(window.slot)})" if window else None,
            "location": location,
            "orders": orders,
        })

    order_rank = {"on_delivery": 0, "idle": 1, "offline": 2}
    partners.sort(key=lambda p: (order_rank[p["state"]], p["full_name"].lower()))
    return {"partners": partners, "counts": counts}
