"""The installed partner APK (no X-App-Build header) must keep working.

It calls ``.toFixed()`` on rating / pickup distance and reads fields that newer
API versions dropped; see app/legacy_compat.py.
"""
from __future__ import annotations

from tests.conftest import _auth
from tests.helpers import accept_first_offer, active_batch, mess_advance, place_order, rider_online

NEW_APP = {"X-App-Build": "2"}


def _rider(rider_token: str, new: bool = False) -> dict:
    return {**_auth(rider_token), **(NEW_APP if new else {})}


def _clear_rating(email: str = "rider@digimess.app") -> None:
    from app.database import SessionLocal
    from app.models.user import User

    with SessionLocal() as db:
        u = db.query(User).filter(User.email == email).one()
        u.rider_profile.rating = None
        db.commit()


def test_profile_rating_is_numeric_for_legacy_app(client, rider_token):
    _clear_rating()
    legacy = client.get("/api/v1/rider/profile", headers=_rider(rider_token))
    assert legacy.status_code == 200, legacy.text
    assert legacy.json()["rating"] == 0.0

    patched = client.patch("/api/v1/rider/profile", headers=_rider(rider_token),
                           json={"app_language": "English"})
    assert patched.status_code == 200 and patched.json()["rating"] == 0.0

    new = client.get("/api/v1/rider/profile", headers=_rider(rider_token, new=True))
    assert new.json()["rating"] is None


def _assigned_delivery(client, rider_token) -> int:
    order = place_order()
    rider_online(client, rider_token)
    for step in ("accept", "prepare", "ready"):
        mess_advance(order["id"], step)
    batch = active_batch(client, rider_token)
    if batch is None:
        accept_first_offer(client, rider_token)
        batch = active_batch(client, rider_token)
    return batch["stops"][0]["delivery_id"]


def test_pickup_screen_fields_for_legacy_app(client, rider_token):
    delivery_id = _assigned_delivery(client, rider_token)
    url = f"/api/v1/deliveries/{delivery_id}/pickup"

    legacy = client.get(url, headers=_rider(rider_token))
    assert legacy.status_code == 200, legacy.text
    body = legacy.json()
    t = body["tracking"]
    assert isinstance(t["distance_km"], (int, float))  # app calls .toFixed(1)
    assert isinstance(t["eta_minutes"], int)
    assert "progress_pct" in t and "route_label" in t
    assert "gps_validation_note" in body

    new = client.get(url, headers=_rider(rider_token, new=True)).json()
    assert "progress_pct" not in new["tracking"]


def test_offers_have_legacy_fields(client, rider_token):
    order = place_order()
    rider_online(client, rider_token)
    for step in ("accept", "prepare", "ready"):
        mess_advance(order["id"], step)
    offers = client.get("/api/v1/rider/offers", headers=_rider(rider_token)).json()
    for o in offers:
        assert o["incentive_cents"] == 0 and o["is_high_demand"] is False


def test_removed_wallet_and_earnings_screens_still_load(client, rider_token):
    h = _rider(rider_token)
    detail = client.get("/api/v1/rider/earnings/detail?view=weekly", headers=h)
    assert detail.status_code == 200, detail.text
    d = detail.json()
    assert isinstance(d["weekly"]["pct_change"], (int, float))
    assert d["weekly"]["buckets"] == [] and d["recent_daily"] == []
    assert d["payout"]["cycle_label"] == "Monthly salary"

    wallet = client.get("/api/v1/rider/wallet", headers=h)
    assert wallet.status_code == 200 and wallet.json()["available_balance_cents"] == 0
    txns = client.get("/api/v1/rider/wallet/transactions?filter=all", headers=h)
    assert txns.json() == {"filter": "all", "count": 0, "items": []}

    withdraw = client.post("/api/v1/rider/wallet/withdraw", headers=h,
                           json={"amount_cents": 100, "account_id": "x"})
    assert withdraw.status_code == 400 and "monthly salary" in withdraw.json()["detail"]
    assert client.post("/api/v1/rider/earnings/cashout", headers=h).status_code == 400


def test_dashboard_has_hotspots_for_legacy_app(client, rider_token):
    resp = client.get("/api/v1/rider/dashboard", headers=_rider(rider_token))
    assert resp.status_code == 200, resp.text
    assert resp.json()["hotspots"] == []
