"""Admin lifecycle: create/delete partners, sign-out, cancel/delete orders, admin accounts."""
from __future__ import annotations

from tests.conftest import _auth, login
from tests.helpers import register_external_order

KEY = "secret-key"


def _admin(client):
    return login(client, "admin", "admin@kadelivery.app")


def test_create_partner_then_login_with_code(client):
    h = _auth(_admin(client))
    r = client.post("/api/v1/admin/partners", headers=h, json={
        "full_name": "Sunil Pawar", "phone": "98220 11223", "vehicle_type": "bike",
        "vehicle_number": "mh20ab1234", "monthly_salary_cents": 1600000,
    })
    assert r.status_code == 201, r.text
    rid = r.json()["rider_id"]
    assert r.json()["phone"] == "+919822011223" and r.json()["partner_code"]
    dup = client.post("/api/v1/admin/partners", headers=h, json={"full_name": "X Y", "phone": "9822011223"})
    assert dup.status_code == 409
    code = client.post(f"/api/v1/admin/partners/{rid}/login-code", headers=h).json()["code"]
    tok = client.post("/api/v1/auth/rider/otp/verify", json={"phone": "9822011223", "code": code})
    assert tok.status_code == 200, tok.text
    me = client.get("/api/v1/auth/me", headers=_auth(tok.json()["access_token"])).json()
    assert me["rider_profile"]["approval_status"] == "approved"


def test_sign_out_and_delete_partner(client):
    h = _auth(_admin(client))
    rid = client.post("/api/v1/admin/partners", headers=h, json={"full_name": "Temp Rider", "phone": "9000011111"}).json()["rider_id"]
    code = client.post(f"/api/v1/admin/partners/{rid}/login-code", headers=h).json()["code"]
    tok = client.post("/api/v1/auth/rider/otp/verify", json={"phone": "9000011111", "code": code}).json()

    out = client.post(f"/api/v1/admin/partners/{rid}/sign-out", headers=h)
    assert out.status_code == 200 and out.json()["sessions_revoked"] == 1
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": tok["refresh_token"]}).status_code == 401

    assert client.post(f"/api/v1/admin/partners/{rid}/delete", headers=h, json={"reason": "left company"}).status_code == 204
    assert client.get(f"/api/v1/admin/partners/{rid}", headers=h).status_code == 404
    listed = client.get("/api/v1/admin/partners?limit=200", headers=h).json()["items"]
    assert rid not in [p["rider_id"] for p in listed]
    # Old access token stops working; the phone number can be reused.
    assert client.get("/api/v1/auth/me", headers=_auth(tok["access_token"])).status_code == 401
    again = client.post("/api/v1/admin/partners", headers=h, json={"full_name": "New Person", "phone": "9000011111"})
    assert again.status_code == 201


def test_cancel_and_delete_order(client):
    from app.config import settings

    settings.integration_api_key = KEY
    try:
        h = _auth(_admin(client))
        ref = register_external_order()
        oid = client.post("/api/v1/partner/orders", json={"order_id": ref}, headers={"X-API-Key": KEY}).json()["internal_id"]
        # Placed orders can be deleted directly; assigned ones must be cancelled first.
        client.post(f"/api/v1/admin/orders/{oid}/assign", headers=h, json={"mode": "external", "provider": "porter"})
        blocked = client.post(f"/api/v1/admin/orders/{oid}/delete", headers=h, json={"reason": "dup order"})
        assert blocked.status_code == 409
        c = client.post(f"/api/v1/admin/orders/{oid}/cancel", headers=h, json={"reason": "customer called"})
        assert c.status_code == 200 and c.json()["status"] == "cancelled"
        assert client.post(f"/api/v1/admin/orders/{oid}/delete", headers=h, json={"reason": "dup order"}).status_code == 204
        assert client.get(f"/api/v1/admin/orders/{oid}", headers=h).status_code == 404
    finally:
        settings.integration_api_key = ""


def test_admin_accounts_management(client):
    h = _auth(_admin(client))
    r = client.post("/api/v1/admin/admins", headers=h, json={
        "email": "ops2@khana.app", "full_name": "Ops Two", "password": "a-strong-pass-1", "admin_role": "operations"})
    assert r.status_code == 201, r.text
    aid = r.json()["id"]
    assert client.post("/api/v1/auth/admin/login", json={"email": "ops2@khana.app", "password": "a-strong-pass-1"}).status_code == 200
    # Non-super admins cannot manage admins.
    ops = login(client, "admin", "ops2@khana.app", "a-strong-pass-1")
    assert client.get("/api/v1/admin/admins", headers=_auth(ops)).status_code == 403
    assert client.patch(f"/api/v1/admin/admins/{aid}", headers=h, json={"admin_role": "support"}).json()["admin_role"] == "support"
    assert client.post(f"/api/v1/admin/admins/{aid}/password", headers=h, json={"password": "another-pass-22"}).status_code == 204
    assert client.post(f"/api/v1/admin/admins/{aid}/delete", headers=h).status_code == 204
    assert client.post("/api/v1/auth/admin/login", json={"email": "ops2@khana.app", "password": "another-pass-22"}).status_code == 401
    # Cannot delete/demote yourself or remove the last super admin.
    me_id = next(a["id"] for a in client.get("/api/v1/admin/admins", headers=h).json() if a["email"] == "admin@kadelivery.app")
    assert client.post(f"/api/v1/admin/admins/{me_id}/delete", headers=h).status_code == 409
    assert client.patch(f"/api/v1/admin/admins/{me_id}", headers=h, json={"admin_role": "support"}).status_code == 409


def test_fleet_live_shows_partner_with_order_and_drop(client):
    from app.config import settings
    from tests.helpers import now_iso

    settings.integration_api_key = KEY
    try:
        h = _auth(_admin(client))
        rtok = login(client, "rider", "rider@digimess.app")
        client.post("/api/v1/rider/online", headers=_auth(rtok))
        client.post("/api/v1/rider/location", headers=_auth(rtok),
                    json={"lat": 18.5210, "lng": 73.8560, "accuracy": 6, "client_timestamp": now_iso()})
        ref = register_external_order()
        oid = client.post("/api/v1/partner/orders", json={"order_id": ref}, headers={"X-API-Key": KEY}).json()["internal_id"]
        rid = next(c["rider_id"] for c in client.get(f"/api/v1/admin/orders/{oid}/candidate-riders", headers=h).json()
                   if c["full_name"] == "Rahul Sharma")
        client.post(f"/api/v1/admin/orders/{oid}/assign", headers=h, json={"mode": "internal", "rider_id": rid})

        fleet = client.get("/api/v1/admin/fleet/live", headers=h).json()
        me = next(p for p in fleet["partners"] if p["rider_id"] == rid)
        assert me["location"]["lat"] == 18.521 and me["location"]["accuracy"] == 6
        assert [o["order_ref"] for o in me["orders"]] == [ref]
        assert me["orders"][0]["delivery_status"] == "offered"
        assert me["orders"][0]["pickup"]["lat"] is not None

        offer = client.get("/api/v1/rider/offers", headers=_auth(rtok)).json()[0]
        client.post(f"/api/v1/deliveries/offers/{offer['id']}/accept", headers=_auth(rtok))
        me = next(p for p in client.get("/api/v1/admin/fleet/live", headers=h).json()["partners"] if p["rider_id"] == rid)
        assert me["state"] == "on_delivery" and me["orders"][0]["delivery_status"] == "accepted"
        assert fleet["counts"]["online"] >= 1
    finally:
        settings.integration_api_key = ""


def test_missing_drop_coordinates_are_geocoded_once(client, monkeypatch):
    from app.database import SessionLocal
    from app.models.order import Order
    from app.services import maps_service, order_hydration_service, partner_order_service

    calls = []

    def fake_geocode(address, near=None, max_km=50.0):
        calls.append(address)
        return (near[0] + 0.01, near[1] + 0.01)

    monkeypatch.setattr(maps_service, "geocode_address", fake_geocode)
    ref = register_external_order(customer_lat=None, customer_lng=None)
    with SessionLocal() as db:
        out = partner_order_service.register_order(db, ref)
        order = db.get(Order, out.internal_id)
        order_hydration_service.hydrate_from_external(db, order)
        db.commit()
        assert order.address_lat is not None and order.address_lng is not None
        order_hydration_service.hydrate_from_external(db, order)  # same address again
        db.commit()
    assert len(calls) == 1


def test_dashboard_analytics_and_order_filters(client):
    from app.config import settings

    settings.integration_api_key = KEY
    try:
        h = _auth(_admin(client))
        ref = register_external_order()
        client.post("/api/v1/partner/orders", json={"order_id": ref}, headers={"X-API-Key": KEY})
        r = client.get("/api/v1/admin/analytics?days=7", headers=h)
        assert r.status_code == 200, r.text
        a = r.json()
        assert a["days"] == 7 and len(a["series"]) == 7 and len(a["hourly"]) == 24
        assert a["totals"]["orders"] >= 1
        assert sum(day["orders"] for day in a["series"]) == a["totals"]["orders"]
        assert sum(a["hourly"]) == a["totals"]["orders"]
        assert client.get("/api/v1/admin/analytics?days=0", headers=h).status_code == 422
        internal = client.get("/api/v1/admin/orders?fulfillment=internal", headers=h).json()
        assert all(o["fulfillment_type"] == "internal" for o in internal["items"])
        assert client.get("/api/v1/admin/orders?fulfillment=bogus", headers=h).status_code == 422
    finally:
        settings.integration_api_key = ""
