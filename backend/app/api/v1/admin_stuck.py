"""Admin controls for deliveries stuck on a partner who went silent mid-trip.

See :mod:`app.services.stuck_delivery_service`.
"""
from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import require_admin_permission
from app.database import get_db
from app.models.enums import AdminRole
from app.models.order import Order
from app.models.user import User
from app.schemas.admin import OrderDetailOut
from app.services import stuck_delivery_service as svc
from app.services.ws_manager import manager

router = APIRouter(prefix="/admin", tags=["admin-stuck"])

_ops = require_admin_permission(AdminRole.operations)
_any_admin = require_admin_permission(AdminRole.partner_verification, AdminRole.operations, AdminRole.support)


class StuckThresholds(BaseModel):
    release_unpicked_minutes: int
    alert_picked_minutes: int
    hard_limit_hours: int


class StuckDeliveryOut(BaseModel):
    order_id: int
    order_ref: str
    delivery_id: int
    delivery_status: str
    picked_up: bool
    on_hold: bool
    rider_id: int | None = None
    rider_name: str | None = None
    rider_phone: str | None = None
    partner_last_seen_at: datetime | None = None
    partner_silent_minutes: int | None = None


class StuckListOut(BaseModel):
    thresholds: StuckThresholds
    items: list[StuckDeliveryOut]


class ForceDeliverBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    credit_partner: bool = True


class ReleaseBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class PartnerTripOut(BaseModel):
    order_id: int
    order_ref: str
    delivery_status: str
    partner_silent_minutes: int


class ClearPartnerOut(BaseModel):
    released_order_ids: list[int]


def _order(db: Session, order_id: int) -> Order:
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


def _detail(db: Session, order: Order) -> OrderDetailOut:
    from app.api.v1.admin import _order_detail_out

    db.refresh(order)
    return _order_detail_out(db, order)


@router.get("/deliveries/stuck", response_model=StuckListOut)
def stuck_deliveries(_: User = Depends(_any_admin), db: Session = Depends(get_db)) -> StuckListOut:
    """Trips whose partner went silent past the limits, plus trips on hold for ops."""
    return StuckListOut(thresholds=StuckThresholds(**svc.thresholds()),
                       items=[StuckDeliveryOut(**r) for r in svc.list_stuck(db)])


@router.post("/orders/{order_id}/force-deliver", response_model=OrderDetailOut)
def force_deliver(
    order_id: int, data: ForceDeliverBody, admin: User = Depends(_ops), db: Session = Depends(get_db)
) -> OrderDetailOut:
    """Mark delivered on the partner's behalf (food reached the customer, app never confirmed)."""
    order = _order(db, order_id)
    svc.force_deliver(db, order, admin, data.reason.strip(), data.credit_partner)
    db.commit()
    manager.publish(order.id)
    return _detail(db, order)


@router.post("/orders/{order_id}/release", response_model=OrderDetailOut)
def release_order(
    order_id: int, data: ReleaseBody, admin: User = Depends(_ops), db: Session = Depends(get_db)
) -> OrderDetailOut:
    """Take the order back from its partner — even after pickup — and reopen it for dispatch."""
    order = _order(db, order_id)
    svc.release_order(db, order, admin, data.reason.strip())
    db.commit()
    manager.publish(order.id)
    return _detail(db, order)


@router.get("/partners/{rider_id}/active-trips", response_model=list[PartnerTripOut])
def partner_active_trips(
    rider_id: int, _: User = Depends(_any_admin), db: Session = Depends(get_db)
) -> list[PartnerTripOut]:
    return [PartnerTripOut(**t) for t in svc.active_trip_for_partner(db, rider_id)]


@router.post("/partners/{rider_id}/clear-active", response_model=ClearPartnerOut)
def clear_partner_trips(
    rider_id: int, data: ReleaseBody, admin: User = Depends(_ops), db: Session = Depends(get_db)
) -> ClearPartnerOut:
    """Release every trip still attached to this partner so they can take new orders."""
    rider = db.get(User, rider_id)
    if rider is None or rider.rider_profile is None:
        raise HTTPException(status_code=404, detail="Partner not found")
    ids = svc.clear_partner(db, rider, admin, data.reason.strip())
    db.commit()
    for oid in ids:
        manager.publish(oid)
    return ClearPartnerOut(released_order_ids=ids)
