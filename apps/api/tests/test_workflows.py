import asyncio
import json
import jwt
import os
from datetime import date, timedelta
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pymongo import AsyncMongoClient

from formline.auth import create_user, password_hasher
from formline.config import Settings
from formline.domain import local_today, now
from formline.main import create_app
from formline.finance import signature
from formline.store import PLATFORM
from formline.worker import build_reminders

HEADERS = {"X-Formline-Client": "native"}
PASS = "Strong temporary password!"


@pytest.fixture
async def service():
    url = os.environ.get("FORMLINE_TEST_MONGO") or "sqlite:///:memory:"
    name = "formline_test_" + uuid4().hex
    app = create_app(Settings(environment="test", demo=True, database_url=url, database_name=name,
                              jwt_secret="test-only-signing-key-never-use-in-service", payment_provider="mock"))
    try:
        async with app.router.lifespan_context(app):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=HEADERS) as client:
                yield app, client
    finally:
        if url.startswith("mongodb"):
            async with AsyncMongoClient(url) as mongo:
                await mongo.drop_database(name)


async def login(client, username, password="12345", tenant=None):
    response = await client.post("/api/v1/auth/login", json={
        "username": username, "password": password, "tenant": tenant,
    })
    assert response.status_code == 200, response.text
    return response.json()


def auth(session):
    return {"Authorization": "Bearer " + session["access_token"]}


async def provision(client, admin, slug):
    response = await client.post("/api/v1/platform/tenants", headers=auth(admin), json={
        "name": slug.title(), "slug": slug, "owner_name": "Synthetic Owner", "owner_username": "owner",
        "owner_password": PASS, "plan_id": "professional",
    })
    assert response.status_code == 201, response.text
    owner = await login(client, "owner", PASS, slug)
    assert (await client.get("/api/v1/members", headers=auth(owner))).status_code == 403
    response = await client.post("/api/v1/auth/password", headers=auth(owner), json={
        "current": PASS, "password": "Changed temporary password!",
    })
    assert response.status_code == 200, response.text
    return owner


@pytest.mark.asyncio
async def test_fitness_zone_checkout_and_calendar_membership(service, monkeypatch):
    _, client = service
    url = "/api/v1/public/fitness-zone-attili"
    catalogue = (await client.get(url)).json()
    assert len(catalogue["plans"]) == 9
    checkout = {
        "plan_id": "cardio-strength-3m", "branch_id": "main", "name": "Checkout Customer",
        "contact": "checkout@example.test", "quote_minor": 299900, "request_id": "calendar-test",
    }
    invalid = await client.post(url + "/checkout", json={**checkout, "quote_minor": 109900})
    assert invalid.status_code == 409
    response = await client.post(url + "/checkout", json=checkout)
    assert response.status_code == 201, response.text
    assert (await client.post(url + "/checkout", json=checkout)).json() == response.json()
    reference = response.json()["reference"]
    unrelated = auth(await login(client, "owner", tenant="elite-fitness"))
    assert not (await client.get("/api/v1/membership-requests", headers=unrelated)).json()["items"]

    owner = auth(await login(client, "fitness-zone-owner", tenant="fitness-zone-attili"))
    inbox = (await client.get("/api/v1/membership-requests", headers=owner)).json()
    assert [row["id"] for row in inbox["items"]] == [reference]
    year = date.fromisoformat(inbox["today"]).year + 1
    decision = {"action": "approve", "starts_on": f"{year}-01-01"}
    endpoint = f"/api/v1/membership-requests/{reference}/decision"
    approved = await client.post(endpoint, headers=owner, json=decision)
    assert approved.status_code == 200, approved.text
    assert (await client.post(endpoint, headers=owner, json=decision)).json()["checkout_status"] == "approved"
    row = (await client.get("/api/v1/membership-requests", headers=owner)).json()["items"][0]
    assert row["membership"]["status"] == "scheduled"
    assert row["membership"]["ends_on"] == f"{year}-03-31"
    assert row["membership"]["member_id"] == approved.json()["member_id"]
    memberships = (await client.get("/api/v1/memberships", headers=owner)).json()
    assert [term["id"] for term in memberships] == [reference]
    monkeypatch.setattr("formline.extras.local_today", lambda _: date(year, 1, 1))
    first_day = (await client.get("/api/v1/membership-requests", headers=owner)).json()["items"][0]["membership"]
    assert first_day["status"] == "active"
    monkeypatch.setattr("formline.extras.local_today", lambda _: date(year, 1, 2))
    next_day = (await client.get("/api/v1/membership-requests", headers=owner)).json()["items"][0]["membership"]
    assert next_day["remaining_days"] == first_day["remaining_days"] - 1


@pytest.mark.asyncio
async def test_member_profile_scopes_fees_and_attendance(service):
    _, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    path = "/api/v1/profile/members/maya"
    response = await client.get(path, headers=owner, params={"days": 0, "limit": 2})
    assert response.status_code == 200, response.text
    profile = response.json()
    assert profile["member"]["name"] == "Maya Chen"
    assert profile["member"]["email"]
    assert profile["branch_name"]
    assert profile["memberships"][0]["price_minor"] > 0
    assert len(profile["attendance"]["items"]) == 2
    assert profile["attendance"]["total"] > 2
    assert profile["attendance"]["items"][0]["check_in"] >= profile["attendance"]["items"][1]["check_in"]
    assert profile["fees"]["totals"]["INR"] == sum(payment["amount_minor"] for payment in profile["fees"]["payments"])
    assert all(payment["member_id"] == "maya" for payment in profile["fees"]["payments"])

    recent = (await client.get(path, headers=owner, params={"days": 1})).json()["attendance"]
    assert recent["days_visited"] <= 1
    next_page = (await client.get(path, headers=owner, params={"days": 0, "limit": 2, "offset": 2})).json()["attendance"]
    assert next_page["items"][0]["id"] not in {visit["id"] for visit in profile["attendance"]["items"]}

    trainer = auth(await login(client, "trainer", tenant="elite-fitness"))
    scoped = await client.get(path, headers=trainer)
    assert scoped.status_code == 200
    assert "attendance" in scoped.json()
    assert "fees" not in scoped.json() and "memberships" not in scoped.json()
    assert (await client.get("/api/v1/profile/members/member-01", headers=trainer)).status_code == 404
    other_gym = auth(await login(client, "fitness-zone-owner", tenant="fitness-zone-attili"))
    assert (await client.get(path, headers=other_gym)).status_code == 404


@pytest.mark.asyncio
async def test_identity_and_rotation(service):
    app, client = service
    owner = await login(client, "owner", tenant="elite-fitness")
    user = await app.state.store.get("users", "elite-fitness", "owner")
    assert user["password_hash"].startswith("$argon2id$")
    assert password_hasher.verify(user["password_hash"], "12345")
    assert (await client.post("/api/v1/auth/login", json={"username":"owner","password":"bad","tenant":"elite-fitness"})).status_code == 401
    rotated = await client.post("/api/v1/auth/refresh", json={"refresh_token":owner["refresh_token"]})
    assert rotated.status_code == 200
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token":owner["refresh_token"]})).status_code == 401
    assert (await client.post("/api/v1/auth/logout", headers=auth(rotated.json()))).status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=auth(owner))).status_code == 401
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token":rotated.json()["refresh_token"]})).status_code == 401


@pytest.mark.asyncio
async def test_cross_tenant_access_and_entitlements(service):
    app, client = service
    admin = await login(client, "superadmin")
    north = auth(await provision(client, admin, "north-gym"))
    other = auth(await provision(client, admin, "south-gym"))
    member_response = await client.post("/api/v1/members", headers=north, json={"name":"Private North Member","email":"north@example.test"})
    assert member_response.status_code == 201, member_response.text
    key = member_response.json()["id"]
    assert "Private North Member" in (await client.get("/api/v1/members/export", headers=north)).text
    assert "Private North Member" not in (await client.get("/api/v1/members/export", headers=other)).text
    for method in ("GET","PATCH","DELETE"):
        args = {"json":{"name":"Cross Tenant Edit"}} if method == "PATCH" else {}
        response = await client.request(method, "/api/v1/members/"+key, headers=other, **args)
        assert response.status_code == 404
    assert (await client.get("/api/v1/progress?member_id="+key, headers=other)).status_code == 404
    assert (await client.get("/api/v1/platform/tenants", headers=other)).status_code == 403
    assert (await client.put("/api/v1/platform/tenants/north-gym/features/progress", headers=auth(admin), json={"enabled":False})).status_code == 200
    assert (await client.get("/api/v1/progress?member_id="+key, headers=north)).status_code == 403
    assert "progress" not in (await client.get("/api/v1/auth/me",headers=north)).json()["features"]
    log = await app.state.store.find("audit_logs", "north-gym", action="entitlement.changed")
    assert len(log) == 1
    assert (await client.put("/api/v1/platform/tenants/north-gym/subscription", headers=auth(admin),
                             json={"plan_id":"professional","expires_on":"2000-01-01","grace_days":0})).status_code == 200
    assert (await client.get("/api/v1/members",headers=north)).status_code == 403


@pytest.mark.asyncio
async def test_core_attendance_membership_progress_and_finance(service):
    app, client = service
    owner = auth(await login(client,"owner",tenant="elite-fitness"))
    customer = auth(await login(client,"customer",tenant="elite-fitness"))
    trainer = auth(await login(client,"trainer",tenant="elite-fitness"))
    assert (await client.get("/api/v1/finance/report", headers=trainer)).status_code == 403
    assert (await client.get("/api/v1/finance/report", headers=customer)).status_code == 403
    initial = (await client.get("/api/v1/dashboard",headers=customer)).json()
    assert initial["member"]["baseline_kg"] == 76.2
    concurrent = await asyncio.gather(*[client.post("/api/v1/attendance/check-in",headers=customer,json={}) for _ in range(2)])
    assert sorted(response.status_code for response in concurrent) == [201,409]
    opened = next(response.json() for response in concurrent if response.status_code == 201)
    checkout = await client.post("/api/v1/attendance/check-out",headers=customer,json={})
    assert checkout.status_code == 200, checkout.text
    assert checkout.json()["id"] == opened["id"] and checkout.json()["duration_seconds"] >= 0
    assert (await client.post("/api/v1/attendance/check-out",headers=customer,json={})).status_code == 409
    assert (await client.post("/api/v1/workouts",headers=customer,json={"title":"Deadlift","sets":3,"reps":8})).status_code == 201
    assert (await client.post("/api/v1/progress",headers=customer,json={"metric":"weight","value":73.2})).status_code == 201
    after = (await client.get("/api/v1/progress",headers=customer)).json()
    assert after["baseline_kg"] == 76.2 and len(after["measurements"]) == 7
    assert (await client.get("/api/v1/progress?member_id=maya",headers=trainer)).status_code == 200
    assert (await client.get("/api/v1/progress?member_id=member-03",headers=trainer)).status_code == 403
    active = initial["membership"]
    freeze = await client.post("/api/v1/memberships/maya/" + active["id"] + "/freeze",headers=owner,json={"days":3})
    assert freeze.status_code == 200, freeze.text
    assert date.fromisoformat(freeze.json()["ends_on"]) == date.fromisoformat(active["ends_on"]) + timedelta(days=3)
    renewal = await client.post("/api/v1/memberships",headers=owner,json={"member_id":"maya","plan_id":"monthly"})
    assert renewal.status_code == 201
    assert date.fromisoformat(renewal.json()["starts_on"]) > date.fromisoformat(freeze.json()["ends_on"])
    ledger_before = (await client.get("/api/v1/finance/report",headers=owner)).json()
    payment = {"member_id":"maya","description":"Test payment","amount_minor":50001,"method":"cash","idempotency_key":"payment-1"}
    first = await client.post("/api/v1/finance/payments",headers=owner,json=payment)
    second = await client.post("/api/v1/finance/payments",headers=owner,json=payment)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    assert (await client.post("/api/v1/finance/payments",headers=owner,json={**payment,"amount_minor":9})).status_code == 409
    receipt = await client.get("/api/v1/finance/payments/"+first.json()["id"]+"/invoice",headers=owner)
    assert receipt.status_code == 200 and receipt.content.startswith(b"%PDF")
    assert (await client.post("/api/v1/finance/expenses", headers=owner, json={
        "description":"Test expense","category":"Utilities","amount_minor":2500,"idempotency_key":"expense-test",
    })).status_code == 201
    ledger_after = (await client.get("/api/v1/finance/report",headers=owner)).json()
    assert ledger_after["collected_minor"] - ledger_before["collected_minor"] == 50001
    assert ledger_after["cash_surplus_minor"] - ledger_before["cash_surplus_minor"] == 47501


@pytest.mark.asyncio
async def test_concurrent_booking_stock_and_payment_retry(service):
    app, client = service
    owner = auth(await login(client,"owner",tenant="elite-fitness"))
    customer = auth(await login(client,"customer",tenant="elite-fitness"))
    coach = auth(await login(client,"trainer",tenant="elite-fitness"))
    assert (await client.get("/api/v1/members/member-01",headers=coach)).status_code == 404
    session = await create_user(app.state.store,"elite-fitness","second",PASS,"Second Member","customer",member_id="member-01")
    second = auth(await login(client,session["username"],PASS,"elite-fitness"))
    class_response = await client.post("/api/v1/classes",headers=owner,json={
        "title":"Single seat","instructor":"Synthetic Trainer","starts_at":(now()+timedelta(hours=2)).isoformat(),"capacity":1,
    })
    assert class_response.status_code == 201
    url = "/api/v1/classes/"+class_response.json()["id"]+"/booking"
    bookings = await asyncio.gather(client.post(url,headers=customer),client.post(url,headers=second))
    assert sorted(response.status_code for response in bookings) == [200,409]
    product = await client.post("/api/v1/inventory",headers=owner,json={
        "name":"Synthetic item","sku":"SYN-1","quantity":1,"price_minor":100,"reorder_at":0,
    })
    assert product.status_code == 201
    url = "/api/v1/inventory/"+product.json()["id"]+"/adjust"
    a,b = await asyncio.gather(*[client.post(url,headers=owner,json={"delta":-1,"reason":"sale","idempotency_key":key})
                                for key in ["stock-a","stock-b"]])
    assert sorted([a.status_code,b.status_code]) == [200,409]
    order = await client.post("/api/v1/payments/orders",headers=customer,json={"plan_id":"monthly"})
    assert order.status_code == 201, order.text
    capture = "/api/v1/payments/mock/"+order.json()["order_id"]+"/capture"
    results = await asyncio.gather(client.post(capture,headers=customer),client.post(capture,headers=customer))
    assert all(response.status_code == 200 for response in results)
    entries = await app.state.store.find("payments","elite-fitness",id=order.json()["order_id"])
    assert len(entries) == 1
    terms = await app.state.store.get("memberships","elite-fitness","maya")
    assert sum(row["id"] == order.json()["order_id"] for row in terms["records"]) == 1
    assert (await client.post("/api/v1/payments/webhooks/razorpay",headers=customer,json={})).status_code == 404


@pytest.mark.asyncio
async def test_renewal_delivery_idempotency(service):
    app, client = service
    store = app.state.store
    tenant = await store.get("tenants",PLATFORM,"elite-fitness")
    expiry = (local_today(tenant)+timedelta(days=2)).isoformat()
    await store.change("memberships","elite-fitness","maya",lambda row: {
        **row, "records":[{**row["records"][0],"ends_on":expiry}],
    })
    await build_reminders(store,"elite-fitness")
    await build_reminders(store,"elite-fitness")
    customer = auth(await login(client,"customer",tenant="elite-fitness"))
    notifications = await client.get("/api/v1/notifications",headers=customer)
    assert notifications.status_code == 200
    assert len(notifications.json()) == 1
    assert (await client.post("/api/v1/notifications/"+notifications.json()[0]["id"]+"/read",headers=customer)).status_code == 200


def test_no_demo_production():
    with pytest.raises(ValueError,match="Production requires MongoDB"):
        Settings(environment="production",demo=True)


@pytest.mark.asyncio
async def test_csv_branch_access_and_expired_token(service):
    app, client = service
    owner_session = await login(client,"owner",tenant="elite-fitness")
    owner = auth(owner_session)
    upload = await client.post("/api/v1/members/import",headers=owner,json={
        "csv_text":"name,email,joined_on\nImported Member,imported@example.test,2025-01-02\nInvalid row,bad-email,2025-01-02",
    })
    assert upload.status_code == 200, upload.text
    assert upload.json()["imported"] == 1
    assert upload.json()["rejected"][0]["row"] == 3
    assert "Imported Member" in (await client.get("/api/v1/members/export",headers=owner)).text
    branch = await client.post("/api/v1/branches",headers=owner,json={"name":"North branch"})
    assert branch.status_code == 201
    await create_user(app.state.store,"elite-fitness","restricted",PASS,"Restricted staff","receptionist",
                      branches=[branch.json()["id"]])
    restricted = auth(await login(client,"restricted",PASS,"elite-fitness"))
    assert (await client.get("/api/v1/members/maya",headers=restricted)).status_code == 404
    assert (await client.get("/api/v1/members",headers=restricted)).json()["total"] == 0
    claims = jwt.decode(owner_session["access_token"],app.state.secret,algorithms=["HS256"],
                        audience="formline-access",issuer="formline")
    claims["exp"] = now() - timedelta(seconds=1)
    expired_token = jwt.encode(claims,app.state.secret,algorithm="HS256")
    assert (await client.get("/api/v1/auth/me",headers={"Authorization":"Bearer "+expired_token})).status_code == 401


@pytest.mark.asyncio
async def test_signed_webhook_uses_order_values(service):
    app, client = service
    customer = auth(await login(client,"customer",tenant="elite-fitness"))
    order = (await client.post("/api/v1/payments/orders",headers=customer,json={"plan_id":"monthly"})).json()
    order_id = order["order_id"]
    config = app.state.config
    config.payment_provider = "razorpay"
    config.razorpay_webhook_secret = "test-only-webhook-secret"
    await app.state.store.change("payment_orders","elite-fitness",order_id,lambda row: {**row,"provider":"razorpay"})
    entity = {"order_id":order_id,"id":"pay_synthetic","status":"captured","amount":order["amount_minor"],"currency":"INR"}
    event = {"event":"payment.captured","payload":{"payment":{"entity":entity}}}
    payload = json.dumps(event).encode()
    url = "/api/v1/payments/webhooks/razorpay"
    assert (await client.post(url,content=payload,headers={"x-razorpay-signature":"invalid"})).status_code == 401
    entity["amount"] += 1
    mismatched = json.dumps(event).encode()
    headers = {"x-razorpay-signature":signature(config.razorpay_webhook_secret,mismatched)}
    assert (await client.post(url,content=mismatched,headers=headers)).status_code == 422
    headers = {"x-razorpay-signature":signature(config.razorpay_webhook_secret,payload)}
    assert (await client.post(url,content=payload,headers=headers)).status_code == 200
    assert (await client.post(url,content=payload,headers=headers)).status_code == 200
    assert len(await app.state.store.find("payments","elite-fitness",id=order_id)) == 1
