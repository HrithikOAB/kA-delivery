"""Compatibility layer for partner-app builds released before the salary model.

The installed partner APK predates several API changes: ratings and route
distances can now be ``null``, some display fields were removed, and wallet /
per-trip earnings endpoints were replaced by the monthly salary. That build
calls ``.toFixed()`` on those numbers and crashes (profile, pickup screens).

Newer app builds send an ``X-App-Build`` header and get the API unchanged.
Requests *without* it are treated as legacy and get:

* the old response shapes on affected endpoints (missing fields filled in,
  ``null`` numbers replaced with 0), via :class:`LegacyResponseMiddleware`;
* read-only stand-ins for the removed wallet / earnings-detail endpoints,
  backed by real delivery counts and the partner's monthly salary.

Remove this module once no partner runs a pre-salary build.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.api.deps import require_approved_rider, require_rider
from app.database import get_db
from app.models.user import User
from app.services import earnings_service, profile_service

APP_BUILD_HEADER = "x-app-build"


def is_legacy_client(request: Request) -> bool:
    return not request.headers.get(APP_BUILD_HEADER)


# --- Response patching -----------------------------------------------------

def _zero_if_none(obj: dict, key: str, zero: Any = 0) -> None:
    if obj.get(key) is None:
        obj[key] = zero


def _payout(p: Any) -> None:
    if isinstance(p, dict):
        p.setdefault("tip_customer", "customer")


def _profile(body: Any) -> None:
    if isinstance(body, dict):
        _zero_if_none(body, "rating", 0.0)


def _pickup(body: Any) -> None:
    if not isinstance(body, dict):
        return
    body.setdefault("gps_validation_note", "")
    t = body.get("tracking")
    if isinstance(t, dict):
        _zero_if_none(t, "distance_km", 0.0)
        _zero_if_none(t, "eta_minutes", 0)
        t.setdefault("progress_pct", 0)
        t.setdefault("route_label", "")


def _completion(body: Any) -> None:
    if not isinstance(body, dict):
        return
    _zero_if_none(body, "active_minutes", 0)
    _zero_if_none(body, "distance_km", 0.0)
    body.setdefault("estimated_minutes", body["active_minutes"])
    body.setdefault("minutes_faster", 0)
    body.setdefault("mess_verified", False)
    body.setdefault("wallet_credited", False)
    _payout(body.get("payout"))


def _handover(body: Any) -> None:
    if isinstance(body, dict):
        body.setdefault("priority_note", "")


def _offer(o: Any) -> None:
    if not isinstance(o, dict):
        return
    o.setdefault("incentive_cents", 0)
    o.setdefault("is_high_demand", False)
    _payout(o.get("payout"))
    summary = o.get("order_summary")
    if isinstance(summary, dict):
        summary.setdefault("no_cash_collection", True)


def _offers(body: Any) -> None:
    for o in body if isinstance(body, list) else [body]:
        _offer(o)


def _dashboard(body: Any) -> None:
    if isinstance(body, dict):
        body.setdefault("hotspots", [])
        body.setdefault("incentive_quest", None)


_ID = r"[^/]+"
_PATCHERS: list[tuple[set[str], re.Pattern[str], Callable[[Any], None]]] = [
    ({"GET", "PATCH"}, re.compile(r"^/api/v1/rider/profile$"), _profile),
    ({"GET"}, re.compile(rf"^/api/v1/deliveries/{_ID}/pickup$"), _pickup),
    ({"POST"}, re.compile(rf"^/api/v1/deliveries/{_ID}/complete$"), _completion),
    ({"GET"}, re.compile(rf"^/api/v1/deliveries/{_ID}/completion$"), _completion),
    ({"GET"}, re.compile(rf"^/api/v1/deliveries/{_ID}/handover$"), _handover),
    ({"GET"}, re.compile(rf"^/api/v1/rider/offers(/{_ID})?$"), _offers),
    ({"GET"}, re.compile(r"^/api/v1/rider/dashboard$"), _dashboard),
]


def _patcher_for(method: str, path: str) -> Callable[[Any], None] | None:
    for methods, pattern, fn in _PATCHERS:
        if method in methods and pattern.match(path):
            return fn
    return None


class LegacyResponseMiddleware(BaseHTTPMiddleware):
    """Reshape JSON responses for legacy app builds on the affected endpoints."""

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        fn = _patcher_for(request.method, request.url.path)
        if (
            fn is None
            or not is_legacy_client(request)
            or not 200 <= response.status_code < 300
            or "application/json" not in response.headers.get("content-type", "")
        ):
            return response
        raw = b"".join([chunk async for chunk in response.body_iterator])
        try:
            body = json.loads(raw)
            fn(body)
            raw = json.dumps(body).encode()
        except (ValueError, TypeError):
            pass  # leave anything unexpected untouched
        headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
        return Response(raw, status_code=response.status_code, headers=headers,
                        media_type="application/json")


# --- Stand-ins for removed endpoints ---------------------------------------

router = APIRouter(prefix="/rider", tags=["legacy-app"], include_in_schema=False)

SALARY_NOTE = "Partners are paid a monthly salary. Wallet withdrawals are no longer available."


def _online_label(minutes: int) -> str:
    return f"{minutes // 60}h {minutes % 60}m"


def _bank(db: Session, user: User) -> dict:
    p = profile_service.build_profile(db, user)
    return {"bank_name": p.get("bank_name", ""), "bank_account_masked": p.get("bank_account_masked", "")}


@router.get("/earnings/detail")
def legacy_earnings_detail(
    view: str = "weekly",
    user: User = Depends(require_approved_rider),
    db: Session = Depends(get_db),
) -> dict:
    summary = earnings_service.summary_for_rider(db, user.id).summary.model_dump()
    delivered = earnings_service._deliveries_for_earnings(db, user.id)
    now = datetime.utcnow()
    week_start = earnings_service._start_of_week(now)
    week = [d for d in delivered if earnings_service._in_range(d, week_start, week_start + timedelta(days=7))]
    week_total = sum(earnings_service._line_total(d) for d in week)
    salary = user.rider_profile.monthly_salary_cents if user.rider_profile else None
    bank = _bank(db, user)
    next_month = (now.replace(day=1) + timedelta(days=32)).replace(day=1)
    return {
        "view": "daily" if view == "daily" else "weekly",
        "summary": summary,
        "weekly": {
            "range_label": f"{week_start:%d %b} – {week_start + timedelta(days=6):%d %b}",
            "total_cents": week_total,
            "pct_change": 0,
            "trips": len(week),
            "online_minutes": 0,
            "online_label": "—",
            "avg_per_delivery_cents": round(week_total / len(week)) if week else 0,
            "buckets": [],
            "peak": None,
        },
        "daily": {
            "total_cents": summary.get("today_earned_cents") or 0,
            "trips": summary.get("today_deliveries") or 0,
            "online_minutes": 0,
            "online_label": "—",
            "buckets": [],
        },
        "payout": {
            "cycle_label": "Monthly salary",
            "cycle_subtitle": SALARY_NOTE,
            "next_date_label": f"{next_month:%d %b %Y}",
            "amount_cents": salary or 0,
            "bank_name": bank["bank_name"],
            "bank_account_masked": bank["bank_account_masked"],
            "bank_verified": bool(bank["bank_name"]),
            "cashout_fee_cents": 0,
        },
        "incentives": [],
        "recent_daily": [],
        "active_incentive_count": 0,
    }


@router.get("/wallet")
def legacy_wallet(user: User = Depends(require_rider), db: Session = Depends(get_db)) -> dict:
    bank = _bank(db, user)
    return {
        "total_balance_cents": 0,
        "locked_balance_cents": 0,
        "available_balance_cents": 0,
        "instant_payout_active": False,
        "updated_label": SALARY_NOTE,
        "bank": {
            "bank_name": bank["bank_name"],
            "account_masked": bank["bank_account_masked"],
            "verified": bool(bank["bank_name"]),
            "label": f"{bank['bank_name']} {bank['bank_account_masked']}".strip() or "No bank account",
        },
        "processing_withdrawal": None,
        "quick_amounts_cents": [],
        "cashout_fee_cents": 0,
        "payout_accounts": [],
        "min_withdraw_cents": 0,
    }


@router.get("/wallet/transactions")
def legacy_wallet_transactions(filter: str = "all", user: User = Depends(require_rider)) -> dict:
    return {"filter": filter, "count": 0, "items": []}


def _no_withdrawals() -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=SALARY_NOTE)


@router.post("/wallet/withdraw")
def legacy_wallet_withdraw(user: User = Depends(require_rider)) -> dict:
    raise _no_withdrawals()


@router.post("/earnings/cashout")
def legacy_cashout(user: User = Depends(require_rider)) -> dict:
    raise _no_withdrawals()
