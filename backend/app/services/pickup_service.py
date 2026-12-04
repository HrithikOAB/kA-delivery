"""Pickup screen data for rider merchant collection flow."""
from __future__ import annotations

from app.models.base import utcnow
from app.models.delivery import Delivery
from app.models.mess import Mess
from app.models.order import Order
from app.models.user import User

from app.services.eta_service import estimate_eta_minutes, haversine_km
from app.services.order_labels import order_ref


def _parse_verified_keys(raw: str) -> set[str]:
    if not raw:
        return set()
    return {k.strip() for k in raw.split(",") if k.strip()}


def _serialize_verified_keys(keys: set[str]) -> str:
    return ",".join(sorted(keys))


def ensure_pickup_defaults(delivery: Delivery, order: Order, mess: Mess | None) -> None:
    """Copy the kitchen's real pickup note/counter onto the delivery (nothing invented)."""
    if not delivery.merchant_pickup_note and mess and mess.pickup_note:
        delivery.merchant_pickup_note = mess.pickup_note
    if not delivery.pickup_counter and mess and mess.pickup_counter_label:
        delivery.pickup_counter = mess.pickup_counter_label


def build_pickup(
    delivery: Delivery,
    order: Order,
    mess: Mess | None,
    rider: User | None,
) -> dict:
    ensure_pickup_defaults(delivery, order, mess)
    verified = _parse_verified_keys(delivery.verified_item_keys)
    checklist = []
    for item in order.items:
        key = f"item-{item.id}"
        note = item.packaging_note or ""
        checklist.append({
            "key": key,
            "name": item.name_snapshot,
            "packaging_note": note,
            "quantity": item.quantity,
            "verified": key in verified,
        })

    rider_lat = rider.rider_profile.last_lat if rider and rider.rider_profile else None
    rider_lng = rider.rider_profile.last_lng if rider and rider.rider_profile else None

    # Real distance/ETA from the partner's last GPS fix to the kitchen.
    distance_km = eta_minutes = None
    if mess and rider_lat is not None and rider_lng is not None:
        distance_km = round(haversine_km(rider_lat, rider_lng, mess.lat, mess.lng), 1)
        eta_minutes = int(round(estimate_eta_minutes(distance_km)))
    arrived = delivery.arrived_at_pickup_at is not None
    track_status = "arrived" if arrived else ("en_route" if distance_km is not None else "locating")
    track_label = {"arrived": "ARRIVED", "en_route": "EN ROUTE", "locating": "LOCATING"}[track_status]

    return {
        "delivery_id": delivery.id,
        "order_id": order.id,
        "ticket_ref": order_ref(order),
        "phase_label": "Go to Pickup",
        "tracking": {
            "eta_minutes": eta_minutes,
            "distance_km": distance_km,
            "track_status": track_status,
            "track_status_label": track_label,
        },
        "merchant": {
            "mess_id": mess.id if mess else 0,
            "name": mess.name if mess else "Kitchen",
            "address": mess.address_text if mess else "",
            "lat": mess.lat if mess else 0.0,
            "lng": mess.lng if mess else 0.0,
            "is_pure_veg": bool(mess and mess.is_pure_veg),
            "phone": (mess.contact_phone if mess else "") or "",
            "counter_label": delivery.pickup_counter or (mess.pickup_counter_label if mess else "") or "",
            "packaging_verified": delivery.packaging_verified,
            "food_ready": delivery.food_ready,
            "pickup_note": delivery.merchant_pickup_note,
        },
        "merchant_pickup_note": delivery.merchant_pickup_note,
        "checklist": checklist,
        "all_verified": bool(checklist) and all(i["verified"] for i in checklist),
        "arrived_at_pickup": delivery.arrived_at_pickup_at is not None,
        "rider_lat": rider_lat,
        "rider_lng": rider_lng,
        "drop_lat": order.address_lat,
        "drop_lng": order.address_lng,
    }


def verify_items(delivery: Delivery, item_keys: list[str]) -> dict:
    keys = set(item_keys)
    delivery.verified_item_keys = _serialize_verified_keys(keys)
    return {"ok": True, "verified_keys": sorted(keys)}


def mark_arrived_at_pickup(delivery: Delivery) -> dict:
    if delivery.arrived_at_pickup_at is None:
        delivery.arrived_at_pickup_at = utcnow()
    delivery.pickup_track_status = "arrived"
    return {
        "ok": True,
        "arrived": True,
        "arrived_at": delivery.arrived_at_pickup_at.isoformat(),
    }
