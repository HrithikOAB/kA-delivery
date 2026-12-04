"""Admin lifecycle actions: create/delete partners, sign out devices, cancel or
delete orders, and manage admin accounts. Every action is audited."""
from __future__ import annotations

import secrets

from fastapi import HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.auth_otp import LoginOtp
from app.models.base import utcnow
from app.models.delivery import Delivery, DeliveryBatch
from app.models.enums import AdminRole, ApprovalStatus, DeliveryStatus, OrderStatus, UserRole
from app.models.order import Order
from app.models.shift import RiderShiftSlot
from app.models.tracking import AuditEvent, RiderLocation
from app.models.delivery_issue import DeliveryIssue
from app.models.user import RiderProfile, User
from app.services import audit_service, notification_service, session_service
from app.services.order_labels import order_ref
from app.services.ws_manager import manager

_PICKED_UP = (DeliveryStatus.picked_up, DeliveryStatus.delivering)


# --- Partners ---------------------------------------------------------------

def _normalize_phone(phone: str) -> str:
    from app.services.auth_service import _normalize_phone as norm

    return norm(phone)


def _phone_taken(db: Session, phone: str, exclude_id: int | None = None) -> bool:
    from app.services.auth_service import _get_by_phone

    other = _get_by_phone(db, phone)
    return other is not None and other.id != exclude_id and other.deleted_at is None


def create_partner(db: Session, admin: User, data: dict) -> User:
    phone = _normalize_phone(data["phone"])
    if not phone:
        raise HTTPException(status_code=422, detail="Enter a valid 10-digit mobile number")
    if _phone_taken(db, phone):
        raise HTTPException(status_code=409, detail="A partner with this mobile number already exists")
    email = (data.get("email") or "").strip().lower() or None
    if email and db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="This email is already used by another account")

    user = User(
        email=email,
        phone=phone,
        full_name=data["full_name"].strip(),
        # Partners sign in with admin login codes; this password is never used.
        hashed_password=hash_password(secrets.token_urlsafe(24)),
        roles=UserRole.rider.value,
    )
    db.add(user)
    db.flush()
    profile = RiderProfile(
        user_id=user.id,
        vehicle_type=data.get("vehicle_type") or "bike",
        vehicle_number=(data.get("vehicle_number") or "").strip().upper(),
        license_number=(data.get("license_number") or "").strip(),
        emergency_contact=(data.get("emergency_contact") or "").strip(),
        operating_hub=(data.get("operating_hub") or "").strip(),
        monthly_salary_cents=data.get("monthly_salary_cents") or None,
        approval_status=ApprovalStatus.approved if data.get("approve", True) else ApprovalStatus.submitted,
        phone_verified=False,
    )
    db.add(profile)
    db.flush()
    from app.services.profile_service import ensure_partner_code

    ensure_partner_code(profile)
    audit_service.record(
        db, actor_user_id=admin.id, action="partner_created", target_type="partner",
        target_id=user.id, detail=f"{user.full_name} {phone} approved={profile.approval_status.value}",
    )
    db.commit()
    db.refresh(user)
    return user


def _revoke_login_codes(db: Session, phone: str | None) -> None:
    if not phone:
        return
    norm = _normalize_phone(phone)
    db.execute(update(LoginOtp).where(LoginOtp.phone == norm, LoginOtp.consumed.is_(False)).values(consumed=True))


def sign_out_partner(db: Session, admin: User, rider_id: int) -> int:
    user = _partner(db, rider_id)
    n = session_service.revoke_all_for_user(db, rider_id, reason="admin_sign_out")
    _revoke_login_codes(db, user.phone)
    if user.rider_profile:
        user.rider_profile.is_online = False
    audit_service.record(
        db, actor_user_id=admin.id, action="partner_signed_out", target_type="partner",
        target_id=rider_id, detail=f"sessions_revoked={n}",
    )
    db.commit()
    return n


def _partner(db: Session, rider_id: int) -> User:
    user = db.get(User, rider_id)
    if user is None or user.rider_profile is None or user.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Partner not found")
    return user


def delete_partner(db: Session, admin: User, rider_id: int, reason: str) -> None:
    """Soft-delete: the account can never sign in again, its phone/email are
    released for reuse, and delivery/salary history is kept for records."""
    user = _partner(db, rider_id)
    carrying = db.execute(
        select(func.count(Delivery.id)).where(Delivery.rider_id == rider_id, Delivery.status.in_(_PICKED_UP))
    ).scalar_one()
    if carrying:
        raise HTTPException(
            status_code=409,
            detail="This partner is carrying an order. Complete or cancel it before deleting the partner.",
        )
    from app.services.partner_admin_service import release_unpicked_work

    released = release_unpicked_work(db, rider_id)
    session_service.revoke_all_for_user(db, rider_id, reason="deleted")
    _revoke_login_codes(db, user.phone)
    db.execute(delete(RiderShiftSlot).where(RiderShiftSlot.rider_id == rider_id))
    old_phone, old_email = user.phone, user.email
    user.is_active = False
    user.deleted_at = utcnow()
    user.suspended_reason = f"Deleted: {reason.strip()}"[:500]
    user.phone = None
    user.email = None
    if user.rider_profile:
        user.rider_profile.is_online = False
    audit_service.record(
        db, actor_user_id=admin.id, action="partner_deleted", target_type="partner", target_id=rider_id,
        reason=reason.strip(),
        detail=f"{user.full_name} phone={old_phone or '-'} email={old_email or '-'} released_orders={released}",
    )
    db.commit()


# --- Orders -----------------------------------------------------------------

def cancel_order(db: Session, admin: User, order_id: int, reason: str) -> Order:
    from app.services.order_admin_service import void_internal_dispatch
    from app.services.state_machine import InvalidTransition, transition_order

    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status == OrderStatus.delivered:
        raise HTTPException(status_code=409, detail="Order is already delivered")
    if order.status == OrderStatus.cancelled:
        return order
    delivery = db.execute(select(Delivery).where(Delivery.order_id == order.id)).scalar_one_or_none()
    rider_id = delivery.rider_id if delivery else None
    void_internal_dispatch(db, order)
    if order.fulfillment_type == "external":
        order.external_status = "cancelled"
    try:
        transition_order(db, order, OrderStatus.cancelled, actor_user_id=admin.id, detail=f"admin: {reason}")
    except InvalidTransition as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    order.cancelled_reason = f"admin:{reason.strip()}"
    audit_service.record(
        db, actor_user_id=admin.id, action="order_cancelled", target_type="order", target_id=order.id,
        order_id=order.id, reason=reason.strip(),
    )
    if rider_id is not None:
        notification_service.notify(
            rider_id, "Order cancelled", f"Order {order_ref(order)} was cancelled by operations.",
            {"order_id": order.id, "type": "order_cancelled"},
        )
    db.commit()
    manager.publish(order.id)
    db.refresh(order)
    return order


def delete_order(db: Session, admin: User, order_id: int, reason: str) -> None:
    """Permanently remove an order that never got delivered (placed or cancelled)."""
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status not in (OrderStatus.placed, OrderStatus.cancelled):
        raise HTTPException(
            status_code=409,
            detail="Only new or cancelled orders can be deleted. Cancel this order first.",
        )
    ref = order_ref(order)
    deliveries = db.execute(select(Delivery).where(Delivery.order_id == order.id)).scalars().all()
    batch_ids = {d.batch_id for d in deliveries}
    for d in deliveries:
        db.delete(d)
    db.flush()
    for bid in batch_ids:
        batch = db.get(DeliveryBatch, bid)
        if batch is not None and not db.execute(
            select(func.count(Delivery.id)).where(Delivery.batch_id == bid)
        ).scalar_one():
            db.delete(batch)
    # Keep audit history and issues, detached from the deleted order.
    db.execute(update(AuditEvent).where(AuditEvent.order_id == order.id).values(order_id=None))
    db.execute(update(RiderLocation).where(RiderLocation.order_id == order.id).values(order_id=None))
    db.execute(update(DeliveryIssue).where(DeliveryIssue.order_id == order.id).values(order_id=None))
    db.delete(order)
    audit_service.record(
        db, actor_user_id=admin.id, action="order_deleted", target_type="order", target_id=order_id,
        reason=reason.strip(), detail=ref,
    )
    db.commit()


# --- Admin accounts -----------------------------------------------------------

def _active_super_admins(db: Session) -> int:
    return db.execute(
        select(func.count(User.id)).where(
            User.admin_role == AdminRole.super_admin, User.is_active.is_(True), User.deleted_at.is_(None)
        )
    ).scalar_one()


def list_admins(db: Session) -> list[User]:
    return list(
        db.execute(
            select(User).where(User.admin_role.is_not(None), User.deleted_at.is_(None)).order_by(User.id)
        ).scalars()
    )


def create_admin(db: Session, actor: User, data: dict) -> User:
    email = data["email"].strip().lower()
    if db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(
        email=email,
        full_name=data["full_name"].strip(),
        hashed_password=hash_password(data["password"]),
        roles=UserRole.admin.value,
        admin_role=AdminRole(data["admin_role"]),
    )
    db.add(user)
    db.flush()
    audit_service.record(
        db, actor_user_id=actor.id, action="admin_created", target_type="admin", target_id=user.id,
        detail=f"{email} role={user.admin_role.value}",
    )
    db.commit()
    db.refresh(user)
    return user


def _admin(db: Session, admin_id: int) -> User:
    user = db.get(User, admin_id)
    if user is None or user.admin_role is None or user.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Admin not found")
    return user


def _guard_last_super(db: Session, target: User, losing_super: bool) -> None:
    if losing_super and target.admin_role == AdminRole.super_admin and target.is_active and _active_super_admins(db) <= 1:
        raise HTTPException(status_code=409, detail="Keep at least one active super admin")


def update_admin(db: Session, actor: User, admin_id: int, data: dict) -> User:
    target = _admin(db, admin_id)
    new_role = AdminRole(data["admin_role"]) if data.get("admin_role") else None
    deactivate = data.get("is_active") is False
    if target.id == actor.id and (deactivate or (new_role and new_role != AdminRole.super_admin)):
        raise HTTPException(status_code=409, detail="You cannot demote or deactivate your own account")
    _guard_last_super(db, target, deactivate or (new_role is not None and new_role != AdminRole.super_admin))
    if new_role:
        target.admin_role = new_role
    if data.get("full_name"):
        target.full_name = data["full_name"].strip()
    if data.get("is_active") is not None:
        target.is_active = bool(data["is_active"])
    audit_service.record(
        db, actor_user_id=actor.id, action="admin_updated", target_type="admin", target_id=target.id,
        detail=f"role={target.admin_role.value} active={target.is_active}",
    )
    db.commit()
    db.refresh(target)
    return target


def reset_admin_password(db: Session, actor: User, admin_id: int, password: str) -> None:
    target = _admin(db, admin_id)
    target.hashed_password = hash_password(password)
    audit_service.record(
        db, actor_user_id=actor.id, action="admin_password_reset", target_type="admin", target_id=target.id,
    )
    db.commit()


def delete_admin(db: Session, actor: User, admin_id: int) -> None:
    target = _admin(db, admin_id)
    if target.id == actor.id:
        raise HTTPException(status_code=409, detail="You cannot delete your own account")
    _guard_last_super(db, target, True)
    target.is_active = False
    target.deleted_at = utcnow()
    old_email = target.email
    target.email = None
    audit_service.record(
        db, actor_user_id=actor.id, action="admin_deleted", target_type="admin", target_id=target.id,
        detail=old_email or "",
    )
    db.commit()
