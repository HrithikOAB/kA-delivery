"""Admin lifecycle endpoints: partners, orders, admin accounts (all audited)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.api.deps import require_admin_permission
from app.database import get_db
from app.models.enums import AdminRole
from app.models.user import User
from app.schemas.admin_manage import (
    AdminUserCreate,
    AdminUserOut,
    AdminUserUpdate,
    FleetOut,
    PartnerCreate,
    PartnerCreatedOut,
    PasswordReset,
    ReasonBody,
    SignOutOut,
)
from app.services import admin_manage_service as svc

router = APIRouter(prefix="/admin", tags=["admin-manage"])

_partner_write = require_admin_permission(AdminRole.partner_verification, AdminRole.operations)
_ops = require_admin_permission(AdminRole.operations)
_super = require_admin_permission()  # super_admin only
_any_admin = require_admin_permission(AdminRole.partner_verification, AdminRole.operations, AdminRole.support)


@router.get("/fleet/live", response_model=FleetOut)
def fleet_live(
    include_offline: bool = Query(default=False),
    _: User = Depends(_any_admin),
    db: Session = Depends(get_db),
) -> FleetOut:
    """Every partner's live position, state and current orders (pickup + drop-offs)."""
    from app.services import fleet_service

    return FleetOut(**fleet_service.live_fleet(db, include_offline))


@router.post("/partners", response_model=PartnerCreatedOut, status_code=201)
def create_partner(data: PartnerCreate, admin: User = Depends(_partner_write), db: Session = Depends(get_db)):
    user = svc.create_partner(db, admin, data.model_dump())
    return PartnerCreatedOut(
        rider_id=user.id, full_name=user.full_name, phone=user.phone,
        partner_code=user.rider_profile.partner_code if user.rider_profile else None,
    )


@router.post("/partners/{rider_id}/sign-out", response_model=SignOutOut)
def sign_out_partner(rider_id: int, admin: User = Depends(_partner_write), db: Session = Depends(get_db)):
    """Sign the partner out of the app on every device and void pending login codes."""
    return SignOutOut(sessions_revoked=svc.sign_out_partner(db, admin, rider_id))


@router.post("/partners/{rider_id}/delete", status_code=204)
def delete_partner(rider_id: int, data: ReasonBody, admin: User = Depends(_partner_write), db: Session = Depends(get_db)):
    svc.delete_partner(db, admin, rider_id, data.reason)
    return Response(status_code=204)


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: int, data: ReasonBody, admin: User = Depends(_ops), db: Session = Depends(get_db)):
    order = svc.cancel_order(db, admin, order_id, data.reason)
    return {"order_id": order.id, "status": order.status.value}


@router.post("/orders/{order_id}/delete", status_code=204)
def delete_order(order_id: int, data: ReasonBody, admin: User = Depends(_ops), db: Session = Depends(get_db)):
    svc.delete_order(db, admin, order_id, data.reason)
    return Response(status_code=204)


@router.get("/admins", response_model=list[AdminUserOut])
def list_admins(_: User = Depends(_super), db: Session = Depends(get_db)):
    return [AdminUserOut.model_validate(u) for u in svc.list_admins(db)]


@router.post("/admins", response_model=AdminUserOut, status_code=201)
def create_admin(data: AdminUserCreate, actor: User = Depends(_super), db: Session = Depends(get_db)):
    return AdminUserOut.model_validate(svc.create_admin(db, actor, data.model_dump()))


@router.patch("/admins/{admin_id}", response_model=AdminUserOut)
def update_admin(admin_id: int, data: AdminUserUpdate, actor: User = Depends(_super), db: Session = Depends(get_db)):
    return AdminUserOut.model_validate(svc.update_admin(db, actor, admin_id, data.model_dump(exclude_unset=True)))


@router.post("/admins/{admin_id}/password", status_code=204)
def reset_password(admin_id: int, data: PasswordReset, actor: User = Depends(_super), db: Session = Depends(get_db)):
    svc.reset_admin_password(db, actor, admin_id, data.password)
    return Response(status_code=204)


@router.post("/admins/{admin_id}/delete", status_code=204)
def delete_admin(admin_id: int, actor: User = Depends(_super), db: Session = Depends(get_db)):
    svc.delete_admin(db, actor, admin_id)
    return Response(status_code=204)
