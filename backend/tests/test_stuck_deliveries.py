"""A partner goes silent mid-trip: automatic rules + admin controls.

Scenario from ops: a partner picked up an order, then went offline for days.
When they came back the order was still on them and they could not take new
offers. See app/services/stuck_delivery_service.py.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import update

from tests.conftest import _auth, login
from tests.helpers import (
    accept_first_offer,
    active_batch,
    drive_to_out_for_delivery,
    mess_advance,
    place_order,
    rider_online,
)

RIDER = "rider@digimess.app"


def _admin(client) -> dict:
    return _auth(login(client, "admin", "admin@kadelivery.app"))


def _rider_id() -> int:
    from app.database import SessionLocal
    from app.models.user import User

    with SessionLocal() as db:
        return db.query(User).filter(User.email == RIDER).one().id


def _go_silent(minutes: int) -> None:
    """Pretend the partner's app last checked in ``minutes`` ago."""
    from app.database import SessionLocal
    from app.models.base import utcnow
    from app.models.tracking import RiderLocation
    from app.models.user import RiderProfile

    then = utcnow() - timedelta(minutes=minutes)
    rid = _rider_id()
    with SessionLocal() as db:
        db.execute(update(RiderProfile).where(RiderProfile.user_id == rid).values(last_online_at=then))
        db.execute(update(RiderLocation).where(RiderLocation.rider_id == rid).values(server_timestamp=then))
        db.commit()


def _sweep() -> dict:
    from app.database import SessionLocal
    from app.services import stuck_delivery_service

    with SessionLocal() as db:
        stats = stuck_delivery_service.sweep(db)
        db.commit()
        return stats


def _accepted_not_picked(client, rider_token) -> dict:
    order = place_order()
    rider_online(client, rider_token)
    for step in ("accept", "prepare", "ready"):
        mess_advance(order["id"], step)
    if active_batch(client, rider_token) is None:
        accept_first_offer(client, rider_token)
    return order


def _new_order_reaches_partner(client, rider_token) -> None:
    """The partner is free again: a new ready order gets to them."""
    rider_online(client, rider_token)
    order = place_order()
    for step in ("accept", "prepare", "ready"):
        mess_advance(order["id"], step)
    batch = active_batch(client, rider_token)
    if batch is None:
        offers = client.get("/api/v1/rider/offers", headers=_auth(rider_token)).json()
        assert offers, "partner should get the new order"
        accept_first_offer(client, rider_token)
        batch = active_batch(client, rider_token)
    assert batch["stops"][0]["order_id"] == order["id"]


# --- The reported case ------------------------------------------------------

def test_partner_back_after_days_is_freed_and_gets_new_orders(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    _go_silent(3 * 24 * 60)  # gone for three days

    # Coming back online runs the rules first: the stale trip is taken off them.
    rider_online(client, rider_token)
    assert active_batch(client, rider_token) is None

    # Held for ops — not re-offered (the food went with the partner).
    detail = client.get(f"/api/v1/admin/orders/{ids['order_id']}", headers=_admin(client)).json()
    assert detail["assignment"]["on_hold"] is True
    assert detail["assignment"]["held_from_rider_name"]
    stuck = client.get("/api/v1/admin/deliveries/stuck", headers=_admin(client)).json()
    assert [i["order_id"] for i in stuck["items"]] == [ids["order_id"]]
    assert stuck["items"][0]["on_hold"] is True

    _new_order_reaches_partner(client, rider_token)


# --- Automatic rules ----------------------------------------------------------

def test_unpicked_trip_is_released_to_pool_after_silence(client, rider_token):
    order = _accepted_not_picked(client, rider_token)
    _go_silent(5)
    assert _sweep()["released"] == 0
    _go_silent(20)
    assert _sweep()["released"] == 1
    assert active_batch(client, rider_token) is None
    detail = client.get(f"/api/v1/admin/orders/{order['id']}", headers=_admin(client)).json()
    assert detail["status"] == "ready" and detail["assignment"]["rider_id"] is None


def test_picked_up_trip_raises_issue_but_stays_with_partner(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    _go_silent(45)
    assert _sweep()["alerted"] == 1
    assert _sweep()["alerted"] == 0  # one issue, not one per tick
    assert active_batch(client, rider_token) is not None  # food is with them

    stuck = client.get("/api/v1/admin/deliveries/stuck", headers=_admin(client)).json()
    item = stuck["items"][0]
    assert item["order_id"] == ids["order_id"] and item["on_hold"] is False
    assert item["partner_silent_minutes"] >= 45
    issues = client.get("/api/v1/admin/issues", headers=_admin(client)).json()["items"]
    assert any(i["issue_type"] == "stuck_delivery" for i in issues)


# --- Admin controls ------------------------------------------------------------

def test_admin_marks_picked_up_order_delivered(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    resp = client.post(
        f"/api/v1/admin/orders/{ids['order_id']}/force-deliver",
        headers=_admin(client), json={"reason": "Customer confirmed on call"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "delivered"
    assert active_batch(client, rider_token) is None
    history = client.get("/api/v1/rider/history?status=completed&period=all", headers=_auth(rider_token))
    assert history.status_code == 200
    assert ids["order_id"] in [d.get("order_id") for d in _history_items(history.json())]
    # Already delivered: a second attempt is refused.
    again = client.post(f"/api/v1/admin/orders/{ids['order_id']}/force-deliver",
                        headers=_admin(client), json={"reason": "again"})
    assert again.status_code == 409


def test_admin_marks_delivered_without_credit(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    resp = client.post(
        f"/api/v1/admin/orders/{ids['order_id']}/force-deliver",
        headers=_admin(client), json={"reason": "Delivered by ops staff", "credit_partner": False},
    )
    assert resp.status_code == 200, resp.text
    from app.database import SessionLocal
    from app.models.delivery import Delivery

    with SessionLocal() as db:
        assert db.get(Delivery, ids["delivery_id"]).rider_id is None


def test_admin_takes_back_picked_up_order_and_reoffers(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    resp = client.post(
        f"/api/v1/admin/orders/{ids['order_id']}/release",
        headers=_admin(client), json={"reason": "Partner phone dead, mess remaking"},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "ready" and body["assignment"]["rider_id"] is None
    assert active_batch(client, rider_token) is None
    # The order is back in the pool and can be offered again.
    cands = client.get(f"/api/v1/admin/orders/{ids['order_id']}/candidate-riders", headers=_admin(client))
    assert cands.status_code == 200


def test_admin_resolves_on_hold_order(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    _go_silent(13 * 60)
    assert _sweep()["held"] == 1
    resp = client.post(f"/api/v1/admin/orders/{ids['order_id']}/force-deliver",
                       headers=_admin(client), json={"reason": "Customer got it"})
    assert resp.status_code == 200, resp.text
    from app.database import SessionLocal
    from app.models.delivery import Delivery

    with SessionLocal() as db:  # credited to the partner it was taken from
        assert db.get(Delivery, ids["delivery_id"]).rider_id == _rider_id()
    stuck = client.get("/api/v1/admin/deliveries/stuck", headers=_admin(client)).json()
    assert stuck["items"] == []


def test_admin_clears_partner_trips(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    rid = _rider_id()
    trips = client.get(f"/api/v1/admin/partners/{rid}/active-trips", headers=_admin(client)).json()
    assert [t["order_id"] for t in trips] == [ids["order_id"]]
    resp = client.post(f"/api/v1/admin/partners/{rid}/clear-active",
                       headers=_admin(client), json={"reason": "Back after leave"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["released_order_ids"] == [ids["order_id"]]
    assert client.get(f"/api/v1/admin/partners/{rid}/active-trips", headers=_admin(client)).json() == []
    _new_order_reaches_partner(client, rider_token)  # the new one, not the old one again


def test_controls_need_operations_role(client, rider_token):
    ids = drive_to_out_for_delivery(client, rider_token)
    verifier = _auth(login(client, "admin", "verifier@digimess.app"))
    for path in ("force-deliver", "release"):
        r = client.post(f"/api/v1/admin/orders/{ids['order_id']}/{path}", headers=verifier, json={"reason": "x" * 5})
        assert r.status_code == 403


def _history_items(body) -> list[dict]:
    if isinstance(body, list):
        return body
    for key in ("items", "deliveries", "runs"):
        if isinstance(body.get(key), list):
            return body[key]
    return []
