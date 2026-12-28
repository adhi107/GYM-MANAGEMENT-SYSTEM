import asyncio
from io import BytesIO
import json
import jwt
import os
from datetime import date, timedelta
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from openpyxl import Workbook
from pymongo import AsyncMongoClient
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

from formline.auth import create_user, password_hasher
from formline.config import Settings
from formline.domain import local_today, now
from formline.main import create_app
from formline.membership_import import preview as preview_memberships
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


@pytest.mark.asyncio
async def test_meal_import_previews_excel_and_csv_before_saving(service):
    _, client = service
    coach = auth(await login(client, "trainer", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    root = "/api/v1/nutrition/templates"
    before = (await client.get(root, headers=coach)).json()
    book = Workbook()
    book.active.append(["Day", "Breakfast", "Lunch"])
    book.active.append(["Monday", "100 g Bananas, raw", "Homemade stew | 1 bowl"])
    book.active.append(["Wednesday", "Bananas, raw 250 g"])
    data = BytesIO()
    book.save(data)
    book.close()
    payload = {"params": {"filename": "Training menu.xlsx"}, "content": data.getvalue()}
    assert (await client.post(root+"/import-preview", headers=member, **payload)).status_code == 403
    response = await client.post(root+"/import-preview", headers=coach, **payload)
    assert response.status_code == 200, response.text
    preview = response.json()
    draft = preview["draft"]
    assert draft["title"] == "Training menu" and draft["cadence"] == "weekly"
    assert preview["unmatched_foods"] == 1 and preview["warnings"]
    assert draft["meals"][0]["calories"] == 89
    assert draft["meals"][1]["foods"][0]["portion"] == "1 bowl"
    assert draft["meals"][2]["calories"] == 222.5
    assert (await client.get(root, headers=coach)).json() == before
    assert (await client.post(root, headers=coach, json=draft)).status_code == 201

    csv = b"Day,Meal,Food,Grams,FDC ID\n1,Breakfast,Bananas raw,100,173944"
    imported = await client.post(root+"/import-preview", headers=coach, params={"filename": "Daily.csv"}, content=csv)
    assert imported.status_code == 200, imported.text
    assert imported.json()["draft"]["meals"][0]["foods"][0]["fdc_id"] == 173944
    rejected = await client.post(root+"/import-preview", headers=coach, params={"filename": "Broken.xlsx"}, content=csv)
    assert rejected.status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize(("cadence", "length"), [("two_week", 14), ("four_week", 28)])
async def test_extended_workout_rotations_repeat_and_respect_end_dates(service, cadence, length):
    _, client = service
    coach = auth(await login(client, "trainer", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    root = "/api/v1/workouts"
    schedule = (await client.get(root+"/schedule", headers=member)).json()
    start = date.fromisoformat(schedule["today"])
    routine = await client.post(root+"/templates", headers=coach, json={
        "title": "Training rotation", "focus": "Mobility", "level": "Beginner", "cadence": cadence,
        "exercises": [{"title": "Walk", "day": 1, "sets": 1, "reps": 1},
                      {"title": "Stretch", "day": length, "sets": 1, "reps": 1}],
    })
    assert routine.status_code == 201, routine.text
    assigned = await client.post(root+"/templates/"+routine.json()["id"]+"/assign", headers=coach, json={
        "member_ids": ["maya"], "starts_on": start.isoformat(), "ends_on": (start+timedelta(days=length)).isoformat(),
    })
    assert assigned.status_code == 200, assigned.text
    schedule = (await client.get(root+"/schedule", headers=member, params={"days": length+2})).json()
    assignment = assigned.json()["assigned"][0]["id"]
    days = [[workout["exercises"][0]["title"] for workout in day["workouts"] if workout["id"] == assignment]
            for day in schedule["days"]]
    assert days == [["Walk"], *([[]] * (length-2)), ["Stretch"], ["Walk"], []]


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
async def test_mobile_setup_requires_single_use_code_and_revokes_existing_session(service):
    _, client = service
    admin = await login(client, "superadmin")
    original = await provision(client, admin, "mobile-setup")
    base = "/api/v1"
    phone = "+919876500011"
    credentials = {"username": "98765 00011", "password": "12345", "tenant": "mobile-setup"}
    owner_setup = base + "/platform/tenants/mobile-setup/owners/owner/phone-setup"
    assert (await client.post(owner_setup, headers=auth(original), json={"phone": phone})).status_code == 403
    result = await client.post(owner_setup, headers=auth(admin), json={"phone": phone})
    assert result.status_code == 200, result.text
    setup = result.json()["login_setup"]
    assert setup["username"] == phone
    assert (await client.get(base+"/auth/me", headers=auth(original))).status_code == 401
    assert (await client.post(base+"/auth/login", json=credentials)).status_code == 401
    signed_in = await client.post(base+"/auth/login", json={**credentials, "setup_code": setup["code"]})
    assert signed_in.status_code == 200, signed_in.text
    pending = signed_in.json()
    assert pending["user"]["must_change_password"]
    assert (await client.get(base+"/members", headers=auth(pending))).status_code == 403
    assert (await client.post(base+"/auth/login", json={**credentials, "setup_code": setup["code"]})).status_code == 401
    changed = await client.post(base+"/auth/password", headers=auth(pending), json={"current": "12345", "password": PASS})
    assert changed.status_code == 200, changed.text
    owner = await login(client, phone, PASS, "mobile-setup")
    assert owner["user"]["id"] == original["user"]["id"]
    assert not owner["user"]["must_change_password"]
    duplicate = await client.post(base+"/staff", headers=auth(owner), json={"name": "Staff", "role": "trainer", "phone": phone})
    assert duplicate.status_code == 409


@pytest.mark.asyncio
async def test_food_reference_calculates_the_selected_meal_portion(service, caplog):
    _, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    root = "/api/v1/nutrition"
    with caplog.at_level("INFO", logger="uvicorn.error.formline"):
        ice_cream = await client.get(root+"/foods", headers=owner, params={"q": "icecream"})
    assert ice_cream.status_code == 200
    assert ice_cream.json()["items"][0]["name"].casefold().startswith("ice cream")
    assert "route=/api/v1/nutrition/foods status=200" in caplog.text
    assert "icecream" not in caplog.text
    foods = (await client.get(root+"/foods", headers=owner, params={"q": "apples raw with skin"})).json()
    assert any(food["id"] == 171688 for food in foods["items"])
    food = (await client.get(root+"/foods/171688", headers=owner)).json()
    nutrients = {row["id"]: row["per_100_g"] for row in food["nutrients"]}
    assert nutrients[1008] == 52
    assert nutrients[1003] == 0.26
    assert nutrients[1004] == 0.17
    plan = await client.post(root+"/templates", headers=owner, json={"title": "Apple portion", "cadence": "daily", "meals": [
        {"day": 1, "slot": "breakfast", "title": "Apple", "foods": [{"fdc_id": 171688, "grams": 250}], "calories": 1},
    ]})
    assert plan.status_code == 201, plan.text
    meal = plan.json()["meals"][0]
    assert meal["calories"] == 130
    assert meal["protein_g"] == 0.65
    assert meal["fat_g"] == 0.425
    assert meal["foods"][0]["portion"] == "250 g"


@pytest.mark.asyncio
async def test_equipment_catalogue_and_member_assignment_are_tenant_scoped(service):
    _, client = service
    root = "/api/v1/equipment"
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    templates = await client.get(root+"/catalogue", headers=owner)
    assert templates.status_code == 200 and len(templates.json()) >= 20
    assets = await client.post(root+"/catalogue/register", headers=owner, json={"catalogue_ids": ["rower", "treadmill"]})
    assert assets.status_code == 201 and len(assets.json()) == 2, assets.text
    path = root+"/"+assets.json()[0]["id"]+"/assignments/maya"
    assert (await client.put(path, headers=member)).status_code == 403
    assert (await client.put(path, headers=owner)).status_code == 200
    assigned = (await client.get(root+"/assigned", headers=member)).json()
    assert assigned[0]["guide"]["technique"]
    other_owner = auth(await login(client, "fitness-zone-owner", tenant="fitness-zone-attili"))
    assert (await client.put(path, headers=other_owner)).status_code == 404
    assert (await client.delete(path, headers=owner)).status_code == 204
    assert (await client.get(root+"/assigned", headers=member)).json() == []


@pytest.mark.asyncio
async def test_platform_gym_controls_isolate_usage_assets_plans_and_access(service):
    _, client = service
    admin_session = await login(client, "superadmin")
    admin = auth(admin_session)
    owner = auth(await provision(client, admin_session, "brand-test"))
    unrelated = auth(await login(client, "owner", tenant="elite-fitness"))
    root = "/api/v1/platform"
    tenant = root+"/tenants/brand-test"
    logo_path = tenant+"/logo"
    members_path = tenant+"/members"
    member = await client.post("/api/v1/members", headers=owner, json={"name":"Brand Test Member","status":"trial"})
    assert member.status_code == 201, member.text
    member_id = member.json()["id"]
    directory = (await client.get(root+"/tenants", headers=admin)).json()
    gym = next(row for row in directory if row["id"] == "brand-test")
    assert gym["usage"] == {"total":1,"seats_used":1,"active":0,"trial":1,"inactive":0,"suspended":0,"archived":0}
    detail = (await client.get(tenant, headers=admin)).json()
    assert detail["branches"][0]["usage"]["trial"] == 1
    assert (await client.get(members_path, headers=unrelated)).status_code == 403
    listed = (await client.get(members_path, headers=admin, params={"status":"trial","q":"Brand Test","limit":1})).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == member_id and "email" not in listed["items"][0]
    access = await client.patch(members_path+"/"+member_id+"/access", headers=admin,
                                json={"version":member.json()["version"],"action":"archive","reason":"Test archival"})
    assert access.status_code == 200 and access.json()["status"] == "archived"
    assert (await client.get(tenant, headers=admin)).json()["usage"]["seats_used"] == 0
    assert (await client.patch(members_path+"/"+member_id+"/access", headers=admin,
                               json={"version":access.json()["version"],"action":"restore","reason":"Test restore"})).json()["status"] == "trial"

    stream = BytesIO()
    Image.new("RGB", (24, 18), "#86bc24").save(stream, "PNG")
    assert (await client.put(logo_path, headers=owner, content=stream.getvalue())).status_code == 403
    assert (await client.put(logo_path, headers=admin, content=b"<svg onload='alert(1)'/>")).status_code == 422
    assert (await client.put(logo_path, headers=admin, content=b"x"*(2*1024*1024+1))).status_code == 413
    first = await client.put(logo_path, headers=admin, content=stream.getvalue())
    assert first.status_code == 200, first.text
    url = first.json()["logo_url"]
    image = await client.get(url)
    assert image.headers["Content-Type"] == "image/png" and image.content.startswith(b"\x89PNG")
    assert (await client.get(url.replace("brand-test","elite-fitness"))).status_code == 404
    assert (await client.get("/api/v1/auth/me", headers=owner)).json()["tenant"]["logo_url"] == url
    assert (await client.get("/api/v1/public/brand-test")).json()["logo_url"] == url
    assert (await client.get("/api/v1/public/brand-test/branding")).json()["logo_url"] == url

    plans = tenant+"/membership-plans"
    created = await client.post(plans, headers=admin,json={"name":"Brand Test Day Pass","duration_days":1,"price_minor":25000})
    plan = created.json()
    assert created.status_code == 201, created.text
    edited = await client.patch(plans+"/"+plan["id"],headers=admin,json={
        "name":plan["name"],"price_minor":28000,"joining_fee_minor":2000,"version":plan["version"],"highlights":["Day access"],
    })
    assert edited.status_code == 200, edited.text
    assert (await client.get("/api/v1/public/brand-test")).json()["plans"][0]["price_minor"] == 28000
    assert not any(row["id"] == plan["id"] for row in (await client.get("/api/v1/public/elite-fitness")).json()["plans"])

    tier = await client.put(root+"/plans/brand-private",headers=admin,json={
        "name":"Private tier","workspace_id":"brand-test","features":["members","memberships","public","workouts"],
        "member_limit":20,"branch_limit":2,"price_minor":199900,
    })
    assert tier.status_code == 200, tier.text
    assert (await client.put(root+"/tenants/elite-fitness/subscription",headers=admin,json={"plan_id":"brand-private"})).status_code == 404
    assert (await client.put(tenant+"/subscription",headers=admin,json={"plan_id":"brand-private"})).status_code == 200
    assert "workouts" in (await client.get("/api/v1/auth/me",headers=owner)).json()["features"]
    override = tenant+"/features/workouts"
    assert (await client.put(override,headers=admin,json={"enabled":False})).status_code == 200
    assert "workouts" not in (await client.get("/api/v1/auth/me",headers=owner)).json()["features"]
    assert "workouts" in (await client.get("/api/v1/auth/me",headers=unrelated)).json()["features"]
    assert (await client.delete(override,headers=admin)).status_code == 204
    assert "workouts" in (await client.get("/api/v1/auth/me",headers=owner)).json()["features"]
    assert (await client.put(tenant+"/features/public",headers=admin,json={"enabled":False})).status_code == 200
    assert (await client.get("/api/v1/public/brand-test")).status_code == 404
    assert (await client.get("/api/v1/public/brand-test/branding")).json()["logo_url"] == url
    assert (await client.delete(logo_path, headers=admin)).json()["logo_url"] is None
    assert (await client.get(url)).status_code == 404
    activity = (await client.get(root+"/activity", headers=admin, params={"workspace":"brand-test","limit":50})).json()
    assert {"branding.logo_uploaded","branding.logo_removed","member.access_updated","entitlement.reset","membership_plan.updated"} <= {
        item["action"] for item in activity["items"]}
    assert (await client.get(root+"/activity", headers=owner)).status_code == 403


@pytest.mark.asyncio
async def test_member_lifecycle_invalidates_sessions_and_preserves_history(service):
    _, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    member = await login(client, "customer", tenant="elite-fitness")
    trainer = auth(await login(client, "trainer", tenant="elite-fitness"))
    endpoint = "/api/v1/members/maya"
    assert (await client.patch(endpoint, headers=trainer, json={"status": "inactive"})).status_code == 403
    assert (await client.patch(endpoint, headers=owner, json={"status": "inactive"})).status_code == 200
    assert (await client.get("/api/v1/dashboard", headers=auth(member))).status_code == 401
    assert (await client.patch(endpoint, headers=owner, json={"status": "active"})).status_code == 200
    refreshed = await client.post("/api/v1/auth/refresh", json={"refresh_token": member["refresh_token"]})
    assert refreshed.status_code == 401
    replacement = await login(client, "customer", tenant="elite-fitness")
    assert (await client.delete(endpoint, headers=owner)).status_code == 204
    assert (await client.get("/api/v1/dashboard", headers=auth(replacement))).status_code == 401
    directory = (await client.get("/api/v1/members?status=archived", headers=owner)).json()
    assert [row["id"] for row in directory["items"]] == ["maya"]
    profile = (await client.get("/api/v1/profile/members/maya", headers=owner)).json()
    assert profile["member"]["status"] == "archived"
    assert profile["memberships"] and profile["attendance"]["last_visit"]
    restored = await client.post(endpoint+"/restore", headers=owner)
    assert restored.json()["status"] == "active"
    assert (await client.get("/api/v1/dashboard", headers=auth(replacement))).status_code == 401


@pytest.mark.asyncio
async def test_workout_templates_batch_scope_snapshot_and_completion(service):
    _, client = service
    trainer = auth(await login(client, "trainer", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    root = "/api/v1/workouts"
    assert (await client.get(root+"/templates", headers=member)).status_code == 403
    payload = {"title": "Strength circuit", "level": "Beginner", "focus": "Strength",
               "exercises": [{"title": "Goblet squat", "sets": 3, "reps": 10}]}
    created = await client.post(root+"/templates", headers=trainer, json=payload)
    assert created.status_code == 201, created.text
    template = created.json()
    edit = root+"/templates/"+template["id"]
    assignment = edit+"/assign"
    assert (await client.post(assignment, headers=trainer, json={"member_ids": ["maya", "member-01"]})).status_code == 404
    assert (await client.get(root+"/programs", headers=member)).json() == []
    batch = {"member_ids": ["maya", "member-03", "maya"]}
    first, second = await asyncio.gather(*(client.post(assignment, headers=trainer, json=batch) for _ in range(2)))
    assert first.status_code == second.status_code == 200
    assigned = first.json()["assigned"]
    assert len(assigned) == 2 and assigned == second.json()["assigned"]
    assert (await client.put(edit, headers=trainer, json={**payload, "version": template["version"],
                                                          "title": "Updated circuit"})).status_code == 200
    program = (await client.get(root+"/programs", headers=member)).json()[0]
    assert program["title"] == payload["title"]
    complete = {"assignment_id": program["id"], "idempotency_key": "completed-01", "minutes": 25}
    assert (await client.post(root+"/programs/complete", headers=member,
                              json={**complete, "assignment_id": assigned[1]["id"]})).status_code == 404
    result = await client.post(root+"/programs/complete", headers=member, json=complete)
    assert result.status_code == 201
    assert (await client.post(root+"/programs/complete", headers=member, json=complete)).json() == result.json()
    assert (await client.delete(root+"/programs/"+program["id"], headers=trainer)).status_code == 204
    assert (await client.get(root+"/programs", headers=member)).json() == []
    assert (await client.get(root, headers=member)).json()["sessions"][0]["id"] == result.json()["id"]


@pytest.mark.asyncio
async def test_weekly_workout_schedule_tracks_unique_completions_and_rest_days(service):
    _, client = service
    coach = auth(await login(client, "trainer", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    root = "/api/v1/workouts"
    template = await client.post(root+"/templates", headers=coach, json={
        "title": "Beginner rotation", "focus": "Fitness", "level": "Beginner", "cadence": "weekly",
        "exercises": [{"title": "Walk", "day": 1, "minutes": 12, "sets": 1, "reps": 1},
                      {"title": "Step-up", "day": 3, "sets": 3, "reps": 10}],
    })
    assert template.status_code == 201, template.text
    assigned = await client.post(root+"/templates/"+template.json()["id"]+"/assign", headers=coach,
                                 json={"member_ids": ["maya"]})
    assert assigned.status_code == 200, assigned.text
    schedule = (await client.get(root+"/schedule", headers=member, params={"days": 8})).json()
    day_one, rest, day_three = schedule["days"][:3]
    assert (schedule["completed"], schedule["remaining"], schedule["total"]) == (0, 3, 3)
    assert not rest["workouts"]
    assert [item["title"] for item in day_three["workouts"][0]["exercises"]] == ["Step-up"]
    payload = {"assignment_id": day_one["workouts"][0]["id"], "workout_on": day_one["date"], "minutes": 12}
    checklist = root+"/programs/"+payload["assignment_id"]+"/days/"+day_one["date"]+"/exercises/0"
    assert (await client.put(checklist, headers=coach, json={"completed": True})).status_code == 403
    assert (await client.put(checklist, headers=member, json={"completed": True})).json() == {"checked_exercises": [0]}
    assert (await client.get(root+"/schedule", headers=member)).json()["days"][0]["workouts"][0]["checked_exercises"] == [0]
    assert (await client.put(checklist, headers=member, json={"completed": False})).json() == {"checked_exercises": []}
    first, second = await asyncio.gather(*(client.post(root+"/programs/complete", headers=member, json=payload) for _ in range(2)))
    assert first.status_code == second.status_code == 201, first.text
    assert first.json()["id"] == second.json()["id"]
    assert [exercise["title"] for exercise in first.json()["exercises"]] == ["Walk"]
    assert (await client.post(root+"/programs/complete", headers=member,
                              json={**payload, "workout_on": day_three["date"]})).status_code == 422
    refreshed = (await client.get(root+"/schedule", headers=coach, params={"days": 8, "member_id": "maya"})).json()
    assert (refreshed["completed"], refreshed["remaining"]) == (1, 2)
    assert refreshed["days"][0]["workouts"][0]["completed"]
    assert refreshed["days"][0]["workouts"][0]["checked_exercises"] == [0]
    program = assigned.json()["assigned"][0]
    changed = await client.put(root+"/programs/"+program["id"], headers=coach, json={
        "title": "Updated rotation", "focus": "Fitness", "level": "Beginner", "cadence": "weekly", "version": program["version"],
        "exercises": [{"title": "Stationary bike", "day": 3, "sets": 1, "reps": 1, "minutes": 20}],
    })
    assert changed.status_code == 200, changed.text
    schedule = (await client.get(root+"/schedule", headers=member)).json()
    assert schedule["days"][0]["workouts"][0]["title"] == "Beginner rotation"
    assert schedule["days"][0]["workouts"][0]["completed"]
    assert schedule["days"][2]["workouts"][0]["title"] == "Updated rotation"
    assert schedule["days"][2]["workouts"][0]["exercises"][0]["title"] == "Stationary bike"

    starter = next(row for row in (await client.get(root+"/templates", headers=coach)).json() if row.get("built_in"))
    starter_input = {key: starter[key] for key in ("title", "level", "focus", "exercises", "version")}
    custom = await client.put(root+"/templates/"+starter["id"], headers=coach, json={**starter_input, "notes": "Updated starter"})
    assert custom.status_code == 200 and custom.json()["id"] == starter["id"]
    assert (await client.put(root+"/templates/"+starter["id"], headers=coach, json=starter_input)).status_code == 409
    plan = (await client.get(root, headers=member)).json()["plans"][0]
    legacy = await client.put(root+"/plans/"+plan["id"], headers=coach, json={
        "title": "Updated strength plan", "sets": 4, "reps": 10, "version": plan["version"],
    })
    assert legacy.status_code == 200 and legacy.json()["sets"] == 4


@pytest.mark.asyncio
async def test_meal_plan_assignment_tracking_and_future_template_update(service):
    _, client = service
    trainer = auth(await login(client, "trainer", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    root = "/api/v1/nutrition"
    assert (await client.get(root+"/templates", headers=member)).status_code == 403
    starters = (await client.get(root+"/templates", headers=trainer)).json()
    assert {row["cadence"] for row in starters} == {"daily", "weekly", "monthly"}
    starter = starters[0]
    starter_input = {key: starter[key] for key in ("title", "cadence", "focus", "meals", "version")}
    customized = await client.put(root+"/templates/"+starter["id"], headers=trainer,
                                  json={**starter_input, "notes": "Gym-specific meal preparation"})
    assert customized.status_code == 200, customized.text
    assert customized.json()["id"] == starter["id"]
    assert (await client.put(root+"/templates/"+starter["id"], headers=trainer, json=starter_input)).status_code == 409
    payload = {"title": "Weekly prep", "cadence": "weekly", "meals": [
        {"day": 1, "slot": "breakfast", "title": "Overnight oats", "foods": [{"name": "Oats", "portion": "½ cup"}]},
        {"day": 2, "slot": "lunch", "title": "Rice bowl", "foods": [{"name": "Rice"}]},
    ]}
    template = await client.post(root+"/templates", headers=trainer, json=payload)
    assert template.status_code == 201, template.text
    endpoint = root+"/templates/"+template.json()["id"]
    assert (await client.post(endpoint+"/assign", headers=trainer, json={"member_ids": ["member-01"]})).status_code == 404
    result = await client.post(endpoint+"/assign", headers=trainer, json={"member_ids": ["maya"], "note": "Prep on Sundays"})
    assignment = result.json()["assigned"][0]["assignment"]
    schedule = (await client.get(root+"/schedule", headers=member)).json()
    today = schedule["today"]
    assert schedule["days"][0]["plan"]["note"] == "Prep on Sundays"
    assert schedule["days"][1]["plan"]["meals"][0]["title"] == "Rice bowl"
    assert schedule["remaining"] == 1
    check = await client.put(root+"/tracking/"+today+"/breakfast", headers=member,
                             json={"assignment_id": assignment["id"], "status": "completed", "note": "Packed ahead"})
    assert check.status_code == 200, check.text
    edit = await client.put(endpoint, headers=trainer, json={**payload, "title": "Updated prep", "version": template.json()["version"]})
    assert edit.status_code == 200, edit.text
    refreshed = await client.post(root+"/assignments/maya/"+assignment["id"]+"/refresh", headers=trainer,
                                  json={"version": assignment["version"]})
    assert refreshed.status_code == 200, refreshed.text
    schedule = (await client.get(root+"/schedule", headers=trainer, params={"member_id": "maya"})).json()
    assert (schedule["completed"], schedule["remaining"]) == (1, 0)
    assert schedule["days"][0]["plan"]["title"] == "Weekly prep"
    assert schedule["days"][0]["plan"]["meals"][0]["tracking"]["note"] == "Packed ahead"
    assert schedule["days"][1]["plan"]["title"] == "Updated prep"
    assert schedule["days"][1]["plan"]["meals"][0]["tracking"] is None
    overlap = await client.post(root+"/templates/"+starters[0]["id"]+"/assign", headers=trainer, json={"member_ids": ["maya"]})
    assert not overlap.json()["assigned"] and overlap.json()["unavailable"][0]["member_id"] == "maya"


@pytest.mark.asyncio
async def test_class_reservations_notices_and_rescheduled_reminders(service, monkeypatch):
    app, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    await create_user(app.state.store, "elite-fitness", "other-class-member", PASS, "Other Member", "customer", member_id="member-01")
    other = auth(await login(client, "other-class-member", PASS, "elite-fitness"))
    root = "/api/v1/classes"
    start = now()+timedelta(hours=2)
    payload = {"title": "Private circuit", "instructor": "Jordan", "branch_id": "main", "starts_at": start.isoformat(),
               "capacity": 2, "duration_minutes": 45, "reminder_minutes": 30, "member_ids": ["maya"],
               "private": True, "request_id": "reserved-circuit"}
    first, second = await asyncio.gather(*(client.post(root, headers=owner, json=payload) for _ in range(2)))
    assert first.status_code == second.status_code == 201, first.text
    row = first.json()
    assert row["id"] == second.json()["id"]
    assert (row["booked_count"], row["notified_members"], row["duration_minutes"]) == (1, 1, 45)
    endpoint = root+"/"+row["id"]
    assert (await client.get(endpoint+"/roster", headers=owner)).json() == [
        {"id": "maya", "name": "Maya Chen", "invited": True, "booked": True},
    ]
    assert (await client.get(endpoint+"/roster", headers=member)).status_code == 403
    assert all(item["id"] != row["id"] for item in (await client.get(root, headers=other)).json())
    assert (await client.post(endpoint+"/booking", headers=other)).status_code == 404

    async def subjects(headers):
        inbox = (await client.get("/api/v1/notifications", headers=headers)).json()
        return [item["subject"] for item in inbox if row["id"] in item.get("link", "")]

    assert await subjects(member) == ["Class reserved"]
    paged = (await client.get("/api/v1/notifications/page", headers=member, params={"limit": 1})).json()
    assert paged["items"][0]["subject"] == "Class reserved"
    assert paged["total"] >= paged["unread"] >= 1
    new_start = start+timedelta(hours=1)
    updated = await client.patch(endpoint, headers=owner, json={
        "title": payload["title"], "instructor": payload["instructor"], "starts_at": new_start.isoformat(),
        "capacity": 2, "version": row["version"],
    })
    assert updated.status_code == 200, updated.text
    monkeypatch.setattr("formline.in_app.now", lambda: start-timedelta(minutes=5))
    assert await subjects(member) == ["Class schedule updated", "Class reserved"]
    monkeypatch.setattr("formline.in_app.now", lambda: new_start-timedelta(minutes=5))
    assert (await subjects(member))[0] == "Upcoming class"
    assert not await subjects(other)
    cancelled = await client.post(endpoint+"/cancel", headers=owner, json={
        "version": updated.json()["version"], "reason": "Equipment maintenance",
    })
    assert cancelled.status_code == 200, cancelled.text
    assert "Class cancelled" in await subjects(member) and "Upcoming class" not in await subjects(member)


@pytest.mark.asyncio
async def test_expense_correction_and_filtered_report(service):
    app, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    trainer = auth(await login(client, "trainer", tenant="elite-fitness"))
    root = "/api/v1/finance"
    tenant = await app.state.store.get("tenants", PLATFORM, "elite-fitness")
    when = local_today(tenant).isoformat()
    payload = {"description": "Filter test invoice", "category": "Filters", "vendor": "Supplier",
               "amount_minor": 1250, "incurred_on": when, "branch_id": "main", "idempotency_key": "expense-test"}
    created = await client.post(root+"/expenses", headers=owner, json=payload)
    assert created.status_code == 201, created.text
    row = created.json()
    correction = {k: payload[k] for k in ("description","category","vendor","incurred_on")}
    correction.update(amount_minor=2500, reason="Correct invoice total", version=row["version"])
    endpoint = root+"/expenses/"+row["id"]
    assert (await client.patch(endpoint, headers=trainer, json=correction)).status_code == 403
    updated = await client.patch(endpoint, headers=owner, json=correction)
    assert updated.json()["corrections"][0]["before"]["amount_minor"] == 1250
    assert (await client.patch(endpoint, headers=owner, json=correction)).status_code == 409
    filters = {"starts_on": when, "ends_on": when, "branch": "main"}
    ledger = (await client.get(root+"/expenses", headers=owner, params={**filters,"category":"filters"})).json()
    assert [(item["id"],item["amount_minor"]) for item in ledger] == [(row["id"],2500)]
    paged = (await client.get(root+"/expenses/page", headers=owner, params={**filters,"q":"supplier","limit":1})).json()
    assert paged["total"] == 1 and paged["items"][0]["id"] == row["id"]
    report = (await client.get(root+"/report", headers=owner, params=filters)).json()
    assert {"category":"Filters","amount_minor":2500} in report["by_category"]
    statement = await client.get(root+"/expenses/export", headers=owner, params={**filters,"category":"filters"})
    assert statement.status_code == 200 and "Supplier" in statement.text and "25.00" in statement.text


@pytest.mark.asyncio
async def test_public_catalogue_uses_each_gym_plan_and_member_features(service):
    _, client = service
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    member = auth(await login(client, "customer", tenant="elite-fitness"))
    admin = auth(await login(client, "superadmin"))
    endpoint = "/api/v1/public/elite-fitness"
    before = (await client.get(endpoint)).json()
    plan = next(row for row in before["plans"] if row["id"] == "monthly")
    data = {"collection": "Strength Club", "description": "Open gym access", "highlights": ["Strength floor", "Equipment orientation"]}
    edit = "/api/v1/membership-plans/monthly/presentation"
    assert (await client.patch(edit, headers=member, json=data)).status_code == 403
    assert (await client.patch(edit, headers=owner, json=data)).status_code == 200
    response = (await client.get(endpoint)).json()
    public_plan = next(row for row in response["plans"] if row["id"] == "monthly")
    assert all(public_plan[key] == value for key, value in data.items())
    assert public_plan["price_minor"] == plan["price_minor"]
    assert "qr" in response["member_features"] and "finance" not in response["member_features"]
    feature = "/api/v1/platform/tenants/elite-fitness/features/qr"
    assert (await client.put(feature, headers=admin, json={"enabled": False})).status_code == 200
    updated = (await client.get(endpoint)).json()["member_features"]
    assert "qr" not in updated and "workouts" in updated
    other = (await client.get("/api/v1/public/fitness-zone-attili")).json()
    assert not any(row.get("collection") == data["collection"] for row in other["plans"])


@pytest.mark.asyncio
async def test_pricing_changes_keep_submitted_quotes_and_retire_plans(service):
    _, client = service
    owner = auth(await login(client,"fitness-zone-owner",tenant="fitness-zone-attili"))
    elite = auth(await login(client,"owner",tenant="elite-fitness"))
    buyer = auth(await login(client,"customer",tenant="elite-fitness"))
    catalogue = "/api/v1/public/fitness-zone-attili"
    plan_id = "cardio-strength-3m"
    existing = next(row for row in (await client.get("/api/v1/membership-plans",headers=owner)).json() if row["id"] == plan_id)
    draft = {"plan_id":plan_id,"branch_id":"main","name":"Quoted Member","contact":"quoted@example.test",
             "quote_minor":299900,"request_id":"price-before-change"}
    quote = await client.post(catalogue+"/checkout",json=draft)
    assert quote.status_code == 201, quote.text
    payload = {"name":existing["name"],"collection":existing["collection"],"description":existing["description"],
               "price_minor":305099,"joining_fee_minor":5000,"version":existing["version"]}
    endpoint = "/api/v1/membership-plans/"+plan_id
    assert (await client.patch(endpoint,headers=buyer,json=payload)).status_code == 403
    assert (await client.patch(endpoint,headers=elite,json=payload)).status_code == 404
    updated = await client.patch(endpoint,headers=owner,json=payload)
    assert updated.status_code == 200, updated.text
    assert (await client.patch(endpoint,headers=owner,json=payload)).status_code == 409
    published = next(row for row in (await client.get(catalogue)).json()["plans"] if row["id"] == plan_id)
    assert (published["price_minor"],published["joining_fee_minor"]) == (305099,5000)
    history = (await client.get(endpoint+"/rate-history",headers=owner)).json()
    assert history[0]["before"]["price_minor"] == 299900
    assert history[0]["after"]["joining_fee_minor"] == 5000
    assert (await client.post(catalogue+"/checkout",json={**draft,"request_id":"stale-price"})).status_code == 409
    assert (await client.post(catalogue+"/checkout",json=draft)).json() == quote.json()
    retired = await client.patch(endpoint,headers=owner,
                                 json={**payload,"retired":True,"version":updated.json()["version"]})
    assert retired.status_code == 200
    assert not any(row["id"] == plan_id for row in (await client.get(catalogue)).json()["plans"])
    assert (await client.post(catalogue+"/checkout",json={**draft,"request_id":"retired","quote_minor":310099})).status_code == 404
    assert (await client.post(catalogue+"/checkout",json=draft)).json() == quote.json()
    inbox = (await client.get("/api/v1/membership-requests",headers=owner)).json()
    reference = quote.json()["reference"]
    approval = await client.post("/api/v1/membership-requests/"+reference+"/decision",headers=owner,
                                 json={"action":"approve","starts_on":inbox["today"]})
    assert approval.status_code == 200, approval.text
    member_id = approval.json()["member_id"]
    memberships = (await client.get("/api/v1/memberships",headers=owner,params={"member_id":member_id})).json()
    assert memberships[0]["price_minor"] == 299900
    assert memberships[0]["joining_fee_minor"] == 0


@pytest.mark.asyncio
async def test_class_updates_preserve_bookings_and_cancelled_history(service):
    _, client = service
    owner = auth(await login(client,"owner",tenant="elite-fitness"))
    member = auth(await login(client,"customer",tenant="elite-fitness"))
    root = "/api/v1/classes"
    values = {"title":"Capacity test","instructor":"Jordan","starts_at":(now()+timedelta(days=7)).isoformat(),"capacity":4}
    created = await client.post(root,headers=owner,json=values)
    assert created.status_code == 201, created.text
    endpoint = root+"/"+created.json()["id"]
    booked = await client.post(endpoint+"/booking",headers=member)
    assert booked.status_code == 200
    change = {**values,"capacity":2,"version":booked.json()["version"]}
    assert (await client.patch(endpoint,headers=member,json=change)).status_code == 403
    assert (await client.patch(endpoint,headers=owner,json={**change,"version":created.json()["version"]})).status_code == 409
    edited = await client.patch(endpoint,headers=owner,json=change)
    assert edited.json()["booked_count"] == 1
    assert edited.json()["capacity"] == 2
    cancelled = await client.post(endpoint+"/cancel",headers=owner,
                                  json={"version":edited.json()["version"],"reason":"Instructor unavailable"})
    assert cancelled.json()["cancellation_reason"] == "Instructor unavailable"
    assert (await client.post(endpoint+"/booking",headers=member)).status_code == 409
    records = (await client.get(root,headers=member)).json()
    saved = next(row for row in records if row["id"] == created.json()["id"])
    assert saved["is_booked"] and saved["cancelled_at"]


@pytest.mark.asyncio
async def test_public_gym_directory_respects_membership_entitlements(service):
    app, client = service
    path = "/api/v1/public/directory/gyms"
    response = await client.get(path)
    assert response.status_code == 200
    assert response.json() == [
        {"slug": "elite-fitness", "name": "Elite Fitness", "logo_url": None},
        {"slug": "fitness-zone-attili", "name": "Fitness Zone Attili", "logo_url": None},
    ]

    store = app.state.store
    admin = auth(await login(client, "superadmin"))
    gym = "/api/v1/platform/tenants/elite-fitness"
    for feature in ("public", "memberships"):
        override = gym + "/features/" + feature
        assert (await client.put(override, headers=admin, json={"enabled": False})).status_code == 200
        assert [row["slug"] for row in (await client.get(path)).json()] == ["fitness-zone-attili"]
        assert (await client.delete(override, headers=admin)).status_code == 204

    assert (await client.patch(gym, headers=admin, json={"status": "suspended"})).status_code == 200
    assert [row["slug"] for row in (await client.get(path)).json()] == ["fitness-zone-attili"]
    assert (await client.get("/api/v1/public/elite-fitness")).status_code == 404
    await store.change("tenant_subscriptions", "fitness-zone-attili", "current",
                       lambda row: {**row, "expires_on": "2000-01-01", "grace_days": 0})
    assert (await client.get(path)).json() == []


async def test_fitness_zone_seed_adopts_existing_requests_and_preserves_gym_edits(tmp_path):
    slug = "fitness-zone-attili"
    path = f"/api/v1/public/{slug}"
    config = Settings(environment="test", demo=False, database_url=f"sqlite:///{(tmp_path / 'seed.sqlite3').as_posix()}")
    legacy = create_app(config)
    async with legacy.router.lifespan_context(legacy):
        async with AsyncClient(transport=ASGITransport(app=legacy), base_url="http://test") as client:
            request = await client.post(path + "/checkout", json={
                "plan_id": "strength-1m", "branch_id": "main", "quote_minor": 89900,
                "request_id": "before-seed", "name": "First Visitor", "contact": "first@example.test",
            })
            assert request.status_code == 201
        assert await legacy.state.store.get("tenants", PLATFORM, slug) is None

    app = create_app(config.model_copy(update={"seed_fitness_zone": True}))
    async with app.router.lifespan_context(app):
        store = app.state.store
        assert await store.find("users", slug) == []
        assert [row["id"] for row in await store.find("tenants", PLATFORM)] == [slug]
        assert await store.get("leads", slug, "checkout-before-seed")
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            gym = (await client.get(path)).json()
            assert gym["checkout_available"]
            assert gym["branches"] == [{"id": "main", "name": "Attili"}]
            assert gym["currency"] == "INR" and len(gym["plans"]) == 9
            assert (await client.get(gym["logo_url"])).headers["content-type"] == "image/png"
        await store.change("tenants", PLATFORM, slug, lambda row: {**row, "accent": "#123456", "status": "suspended"})
        await store.change("branches", slug, "main", lambda row: {**row, "name": "Attili Training Centre"})
        await store.change("membership_plans", slug, "strength-1m", lambda row: {**row, "price_minor": 95000, "retired": True})

    async with app.router.lifespan_context(app):
        store = app.state.store
        tenant = await store.get("tenants", PLATFORM, slug)
        assert (tenant["accent"], tenant["status"]) == ("#123456", "suspended")
        assert (await store.get("branches", slug, "main"))["name"] == "Attili Training Centre"
        plan = await store.get("membership_plans", slug, "strength-1m")
        assert plan["price_minor"] == 95000 and plan["retired"]
        assert len(await store.find("membership_plans", slug)) == 9
        assert len(await store.find("leads", slug)) == 1


def test_membership_import_extracts_pdf_and_scanned_flyer():
    rows = ["Strength Plan   1 month   INR 899", "Cardio Plan   3 months   INR 2999"]
    text_pdf = BytesIO()
    pdf = Canvas(text_pdf)
    for index, row in enumerate(rows):
        pdf.drawString(55, 760-index*30, row)
    pdf.save()

    image = Image.new("RGB", (1250, 370), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=44)
    for index, row in enumerate(rows):
        draw.text((38, 40+100*index), row, font=font, fill="black")
    png = BytesIO()
    image.save(png, "PNG")
    scanned_pdf = BytesIO()
    pdf = Canvas(scanned_pdf)
    pdf.drawImage(ImageReader(image), 30, 500, width=535, height=158)
    pdf.save()

    for source, suffix in [(text_pdf, ".pdf"), (png, ".png"), (scanned_pdf, ".pdf")]:
        result = preview_memberships(source.getvalue(), suffix, "INR")
        assert [(plan.duration_months, plan.price_minor) for plan in result.plans] == [(1, 89900), (3, 299900)]


async def test_membership_import_preview_publish_and_offer_edit_are_gym_scoped(service):
    _, client = service
    root = "/api/v1"
    owner = auth(await login(client, "owner", tenant="elite-fitness"))
    customer = auth(await login(client, "customer", tenant="elite-fitness"))
    admin = auth(await login(client, "superadmin"))
    gym = root + "/membership-plans"
    other = root + "/platform/tenants/fitness-zone-attili/membership-plans"
    source = b"Plan name,Duration,Price,Offer price,Joining fee,Offer\nSummer Strength,3 months,1300,999,0,New member offer\n"
    for endpoint, headers in [(gym, customer), (other, owner)]:
        denied = await client.post(endpoint+"/import-preview?filename=flyer.csv", headers=headers, content=source)
        assert denied.status_code == 403

    response = await client.post(gym+"/import-preview?filename=flyer.csv", headers=owner, content=source)
    draft = response.json()["plans"][0]
    assert response.status_code == 200
    assert (draft["price_minor"], draft["duration_months"], draft["offer"]) == (99900, 3, "New member offer")
    assert not any(plan["name"] == draft["name"] for plan in (await client.get(gym, headers=owner)).json())

    plan = {"name": draft["name"], "price_minor": 109900, "joining_fee_minor": 0, "duration_days": 90,
            "duration_months": 3, "offer": "Summer offer"}
    request = {"request_id": "reviewed-flyer", "plans": [plan]}
    for _ in range(2):
        published = await client.post(gym+"/import-publish", headers=owner, json=request)
        assert published.status_code == 201 and published.json() == {"published": 1}
    duplicate = await client.post(gym+"/import-publish", headers=owner, json={**request, "request_id": "duplicate"})
    assert duplicate.status_code == 409

    elite_page = root + "/public/elite-fitness"
    fitness_page = root + "/public/fitness-zone-attili"
    elite_plans = [row for row in (await client.get(elite_page)).json()["plans"] if row["name"] == plan["name"]]
    assert len(elite_plans) == 1 and elite_plans[0]["offer"] == "Summer offer"
    assert elite_plans[0]["term"] == "3 months"
    assert all(row["name"] != plan["name"] for row in (await client.get(fitness_page)).json()["plans"])
    plan_path = gym+"/"+elite_plans[0]["id"]+"/presentation"
    assert (await client.patch(plan_path, headers=owner, json={"offer": None})).status_code == 200
    assert next(row for row in (await client.get(elite_page)).json()["plans"] if row["id"] == elite_plans[0]["id"])["offer"] is None

    admin_preview = await client.post(other+"/import-preview?filename=flyer.csv", headers=admin, content=source)
    assert admin_preview.status_code == 200
    assert (await client.post(other+"/import-publish", headers=admin, json=request)).status_code == 201
    assert any(row["name"] == plan["name"] and row["price_minor"] == 109900
               for row in (await client.get(fitness_page)).json()["plans"])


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
    plan = await app.state.store.get("membership_plans","elite-fitness","monthly")
    fee = 2500
    updated = await client.patch("/api/v1/membership-plans/monthly",headers=owner,json={
        "name":plan["name"],"price_minor":plan["price_minor"],"joining_fee_minor":fee,"version":plan["version"],
    })
    assert updated.status_code == 200, updated.text
    stale = await client.post("/api/v1/payments/orders",headers=customer,
                              json={"plan_id":"monthly","quote_minor":plan["price_minor"]})
    assert stale.status_code == 409
    total = plan["price_minor"]+fee
    order = await client.post("/api/v1/payments/orders",headers=customer,json={"plan_id":"monthly","quote_minor":total})
    assert order.status_code == 201, order.text
    assert order.json()["amount_minor"] == total
    capture = "/api/v1/payments/mock/"+order.json()["order_id"]+"/capture"
    results = await asyncio.gather(client.post(capture,headers=customer),client.post(capture,headers=customer))
    assert all(response.status_code == 200 for response in results)
    entries = await app.state.store.find("payments","elite-fitness",id=order.json()["order_id"])
    assert len(entries) == 1 and entries[0]["amount_minor"] == total
    terms = await app.state.store.get("memberships","elite-fitness","maya")
    issued = [row for row in terms["records"] if row["id"] == order.json()["order_id"]]
    assert len(issued) == 1 and issued[0]["price_minor"] == plan["price_minor"] and issued[0]["joining_fee_minor"] == fee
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
    assert (await client.post("/api/v1/notifications/read-all",headers=customer)).json() == {"read_count":1}
    assert (await client.post("/api/v1/notifications/read-all",headers=customer)).json() == {"read_count":0}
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
