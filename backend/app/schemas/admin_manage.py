"""Schemas for admin lifecycle actions (partners, orders, admin accounts)."""
from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.enums import AdminRole


class PartnerCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    phone: str = Field(min_length=10, max_length=20)
    email: EmailStr | None = None
    vehicle_type: str = Field(default="bike", max_length=32)
    vehicle_number: str = Field(default="", max_length=32)
    license_number: str = Field(default="", max_length=64)
    emergency_contact: str = Field(default="", max_length=32)
    operating_hub: str = Field(default="", max_length=255)
    monthly_salary_cents: int | None = Field(default=None, ge=0, le=100_000_000)
    approve: bool = True


class PartnerCreatedOut(BaseModel):
    rider_id: int
    full_name: str
    phone: str | None
    partner_code: str | None


class ReasonBody(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class SignOutOut(BaseModel):
    sessions_revoked: int


class AdminUserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str | None
    full_name: str
    admin_role: AdminRole
    is_active: bool
    created_at: datetime


class AdminUserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=255)
    password: str = Field(min_length=10, max_length=128)
    admin_role: AdminRole


class AdminUserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=255)
    admin_role: AdminRole | None = None
    is_active: bool | None = None


class PasswordReset(BaseModel):
    password: str = Field(min_length=10, max_length=128)


class FleetPoint(BaseModel):
    name: str = ""
    address: str = ""
    phone: str | None = None
    lat: float | None = None
    lng: float | None = None


class FleetDrop(BaseModel):
    customer_name: str = ""
    phone: str | None = None
    address: str = ""
    note: str = ""
    lat: float | None = None
    lng: float | None = None


class FleetOrder(BaseModel):
    order_id: int
    order_ref: str
    order_status: str
    delivery_status: str
    sequence: int
    picked_up: bool
    pickup: FleetPoint
    dropoff: FleetDrop


class FleetLocation(BaseModel):
    lat: float
    lng: float
    heading: float | None = None
    speed: float | None = None
    accuracy: float | None = None
    updated_at: datetime
    is_stale: bool
    age_seconds: float


class FleetPartner(BaseModel):
    rider_id: int
    full_name: str
    phone: str | None = None
    partner_code: str | None = None
    vehicle_type: str = ""
    vehicle_number: str = ""
    is_online: bool
    state: str  # on_delivery | idle | offline
    shift_label: str | None = None
    location: FleetLocation | None = None
    orders: list[FleetOrder] = []


class FleetOut(BaseModel):
    partners: list[FleetPartner]
    counts: dict[str, int]
