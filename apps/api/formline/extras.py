from datetime import date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator

from .auth import Current, digest
from .cache import cache_catalogue, read_catalogue
from .in_app import available_notices
from .domain import (ROLE_PERMISSIONS, Identifier, Input, Label, MemberInput, Money, audit, deny, entitlements,
                     local_today, missing, now, parse_time, stamp, tenant_logo_url)
from .equipment_catalogue import CATALOGUE
from .operations import ACTIVE_MEMBER, assign_membership, branch_exists, membership_records, new_member, sessions_for
from .store import PLATFORM, Conflict

router = APIRouter(tags=["Gym services"])


class Product(Input):
    name: Label
    sku: Identifier
    branch_id: Identifier = "main"
    quantity: int = Field(ge=0, le=1_000_000)
    price_minor: Money
    reorder_at: int = Field(ge=0, le=1_000_000)


class Movement(Input):
    delta: int = Field(ge=-1_000_000, le=1_000_000)
    reason: Label
    idempotency_key: Identifier


class Asset(Input):
    name: Label
    asset_code: Identifier
    branch_id: Identifier = "main"
    status: Literal["operational", "service", "retired"] = "operational"
    due_on: date | None = None
    notes: str = Field(default="", max_length=500)
    catalogue_id: Identifier | None = None
    instructions: str = Field(default="", max_length=4000)

    @field_validator("catalogue_id")
    @classmethod
    def known_guide(cls, value):
        if value is not None and value not in CATALOGUE:
            raise ValueError("Choose an equipment guide from the catalogue")
        return value


class Lead(Input):
    name: Label
    branch_id: Identifier = "main"
    contact: Label
    source: Literal["walk_in", "website", "referral", "social", "corporate"] = "walk_in"
    stage: Literal["new", "contacted", "trial", "converted", "lost"] = "new"
    follow_up: date | None = None
    notes: str = Field(default="", max_length=500)


class Locker(Input):
    name: Label
    branch_id: Identifier = "main"
    status: Literal["available", "maintenance"] = "available"


class LockerAssignment(Input):
    member_id: Identifier
    expires_on: date
    deposit_minor: Money = 0


class Wellness(Input):
    category: Literal["meal", "water", "sleep", "note"]
    description: Label
    member_id: Identifier | None = None
    amount: float | None = Field(default=None, gt=0, le=10000, allow_inf_nan=False)


class PayrollInput(Input):
    employee_name: Label
    branch_id: Identifier = "main"
    period: date
    salary_minor: Money
    commission_minor: Money = 0
    incentive_minor: Money = 0


class TrainerSession(Input):
    trainer_id: Identifier
    member_id: Identifier | None = None
    starts_at: datetime

    @field_validator("starts_at")
    @classmethod
    def valid_start(cls, value):
        if value.utcoffset() is None or value.minute not in (0, 30) or value.second or value.microsecond:
            raise ValueError("Use a timezone-aware start time on the half hour")
        return value


async def scoped(actor, feature, collection):
    actor.require(feature)
    return sorted([row for row in await actor.store.find(collection, actor.tenant_id) if actor.visible(row)],
                  key=lambda row: row["created_at"], reverse=True)


async def add_scoped(actor, feature, collection, payload, key=None, **extra):
    actor.require(feature)
    await branch_exists(actor, payload.branch_id)
    return await actor.store.add(collection, actor.tenant_id, {
        **payload.model_dump(mode="json"), **extra, "created_at": stamp(),
    }, key)


@router.get("/inventory")
async def inventory(actor: Current):
    return await scoped(actor, "inventory", "inventory_products")


@router.post("/inventory", status_code=201)
async def product_add(payload: Product, actor: Current):
    return await add_scoped(actor, "inventory", "inventory_products", payload,
                            payload.branch_id + "-" + payload.sku.casefold(), movements=[])


@router.post("/inventory/{key}/adjust")
async def stock_adjust(key: str, payload: Movement, actor: Current):
    actor.require("inventory")
    if not payload.delta:
        raise HTTPException(422, "Stock adjustment must be nonzero")

    def adjust(row):
        actor.branch(row["branch_id"])
        movements = row["movements"]
        prior = next((event for event in movements if event["id"] == payload.idempotency_key), None)
        if prior:
            if prior["delta"] != payload.delta or prior["reason"] != payload.reason:
                raise Conflict("Stock movement idempotency key already used")
            return row
        quantity = row["quantity"] + payload.delta
        if quantity < 0:
            raise Conflict("Stock quantity cannot be negative")
        return {**row, "quantity": quantity, "movements": [*movements, {
            "id": payload.idempotency_key, "delta": payload.delta, "reason": payload.reason,
            "by": actor.user["id"], "created_at": stamp(),
        }]}

    row = await actor.store.change("inventory_products", actor.tenant_id, key, adjust)
    if not row:
        missing()
    return row


@router.get("/equipment")
async def assets(actor: Current):
    return await scoped(actor, "equipment", "equipment")


@router.post("/equipment", status_code=201)
async def asset_add(payload: Asset, actor: Current):
    return await add_scoped(actor, "equipment", "equipment", payload,
                            payload.branch_id + "-" + payload.asset_code.casefold())


@router.put("/equipment/{key}")
async def asset_update(key: str, payload: Asset, actor: Current):
    actor.require("equipment")
    await branch_exists(actor, payload.branch_id)

    def update(row):
        actor.branch(row["branch_id"])
        keep = {field for field in ("catalogue_id", "instructions") if field not in payload.model_fields_set}
        return {**row, **payload.model_dump(mode="json", exclude=keep)}

    row = await actor.store.change("equipment", actor.tenant_id, key, update)
    if not row:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "equipment.updated", key)
    return row


@router.get("/crm")
async def leads(actor: Current):
    return await scoped(actor, "crm", "leads")


@router.post("/crm", status_code=201)
async def lead_add(payload: Lead, actor: Current):
    return await add_scoped(actor, "crm", "leads", payload)


@router.put("/crm/{key}")
async def lead_update(key: str, payload: Lead, actor: Current):
    actor.require("crm")
    await branch_exists(actor, payload.branch_id)

    def update(row):
        actor.branch(row["branch_id"])
        return {**row, **payload.model_dump(mode="json")}

    row = await actor.store.change("leads", actor.tenant_id, key, update)
    if not row:
        missing()
    return row


@router.get("/lockers")
async def lockers(actor: Current):
    return await scoped(actor, "lockers", "lockers")


@router.post("/lockers", status_code=201)
async def locker_add(payload: Locker, actor: Current):
    return await add_scoped(actor, "lockers", "lockers", payload, assignment=None)


@router.put("/lockers/{key}/assignment")
async def assign_locker(key: str, payload: LockerAssignment, actor: Current):
    actor.require("lockers")
    member = await actor.member(payload.member_id)
    today = local_today(actor.tenant)
    if payload.expires_on < today:
        raise HTTPException(422, "Locker expiry must be today or later")

    def assign(row):
        actor.branch(row["branch_id"])
        allocation = row["assignment"]
        if allocation and date.fromisoformat(allocation["expires_on"]) >= today:
            raise Conflict("Locker already allocated")
        if row["status"] != "available" or row["branch_id"] != member["branch_id"]:
            raise Conflict("Locker is unavailable at the member's branch")
        return {**row, "assignment": {**payload.model_dump(mode="json"), "member_name": member["name"]}}

    row = await actor.store.change("lockers", actor.tenant_id, key, assign)
    if not row:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "locker.assigned", key,
                member_id=member["id"], expires_on=payload.expires_on.isoformat())
    return row


@router.delete("/lockers/{key}/assignment", status_code=204)
async def release_locker(key: str, actor: Current):
    actor.require("lockers")

    def release(row):
        actor.branch(row["branch_id"])
        return {**row, "assignment": None}

    if not await actor.store.change("lockers", actor.tenant_id, key, release):
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "locker.released", key)


@router.get("/wellness")
async def wellness_list(actor: Current, member_id: Identifier | None = None):
    actor.require("wellness")
    member = await actor.member(member_id, consent=True)
    return sorted(await actor.store.find("wellness_logs", actor.tenant_id, member_id=member["id"]),
                  key=lambda row: row["created_at"], reverse=True)


@router.post("/wellness", status_code=201)
async def wellness_log(payload: Wellness, actor: Current):
    actor.require("wellness")
    member = await actor.member(payload.member_id, consent=True)
    return await actor.store.add("wellness_logs", actor.tenant_id, {
        **payload.model_dump(mode="json"), "member_id": member["id"], "branch_id": member["branch_id"], "created_at": stamp(),
    })


@router.get("/payroll")
async def payroll_list(actor: Current):
    return await scoped(actor, "payroll", "payroll")


@router.post("/payroll", status_code=201)
async def payroll_add(payload: PayrollInput, actor: Current):
    return await add_scoped(actor, "payroll", "payroll", payload,
                            gross_minor=payload.salary_minor + payload.commission_minor + payload.incentive_minor)


@router.get("/trainers")
async def trainer_directory(actor: Current):
    actor.require("trainers")
    allowed = actor.user["branch_ids"]
    return [{"id": row["id"], "name": row["name"], "role": row["role"]} for row in
            await actor.store.find("users", actor.tenant_id) if row["role"] in {"trainer", "coach", "nutrition"}
            and (not allowed or not row["branch_ids"] or set(allowed).intersection(row["branch_ids"]))]


@router.post("/trainers/sessions", status_code=201)
async def trainer_booking(payload: TrainerSession, actor: Current):
    actor.require("trainers")
    if payload.starts_at <= now():
        raise HTTPException(422, "Choose a future training time")
    member = await actor.member(payload.member_id)
    trainer = await actor.store.get("users", actor.tenant_id, payload.trainer_id)
    if not trainer or trainer["role"] not in {"trainer", "coach", "nutrition"}:
        missing()
    if trainer["branch_ids"] and member["branch_id"] not in trainer["branch_ids"]:
        missing()
    if actor.coach and trainer["id"] != actor.user["id"]:
        deny()
    start = payload.starts_at.astimezone(now().tzinfo)
    key = trainer["id"] + "-" + str(int(start.timestamp()))
    values = {
        "trainer_id": trainer["id"], "trainer_name": trainer["name"], "branch_id": member["branch_id"],
        "member_id": member["id"], "member_name": member["name"], "starts_at": start.isoformat(),
        "duration_minutes": 30, "created_at": stamp(), "status": "booked",
    }
    try:
        return await actor.store.add("trainer_sessions", actor.tenant_id, values, key)
    except Conflict:
        def rebook(old):
            if old.get("status") != "cancelled":
                raise Conflict("The trainer already has a booking at this time")
            return {**old, **values}

        return await actor.store.change("trainer_sessions", actor.tenant_id, key, rebook)


@router.get("/trainers/sessions")
async def training_sessions(actor: Current):
    rows = await scoped(actor, "trainers", "trainer_sessions")
    return [row for row in rows if (not actor.customer or actor.user["member_id"] == row["member_id"])
            and (not actor.coach or actor.user["id"] == row["trainer_id"])]


@router.post("/trainers/sessions/{key}/cancel")
async def cancel_training(key: str, actor: Current, version: int = Query(ge=1)):
    actor.require("trainers")

    def cancel(row):
        actor.branch(row["branch_id"])
        if ((actor.customer and row["member_id"] != actor.user["member_id"])
                or (actor.coach and row["trainer_id"] != actor.user["id"])):
            missing()
        if parse_time(row["starts_at"]) <= now():
            raise Conflict("Only upcoming appointments can be cancelled")
        if row["version"] != version:
            raise Conflict("This appointment changed. Refresh the schedule before cancelling.")
        return {**row, "status": "cancelled"}

    row = await actor.store.change("trainer_sessions", actor.tenant_id, key, cancel)
    if not row:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "training.cancelled", key,
                member_id=row["member_id"])
    return row


class Device(Input):
    token: str = Field(min_length=15, max_length=250, pattern=r"^(ExpoPushToken|ExponentPushToken)\[[a-zA-Z0-9_-]+\]$")


@router.get("/notifications")
async def notifications(actor: Current):
    actor.require("notifications")
    return (await available_notices(actor))[:100]


@router.get("/notifications/page")
async def notifications_page(actor: Current, offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=100)):
    actor.require("notifications")
    rows = await available_notices(actor)
    return {"items": rows[offset:offset + limit], "total": len(rows), "unread": sum(not row["read"] for row in rows)}


@router.post("/notifications/{key}/read")
async def mark_read(key: str, actor: Current):
    actor.require("notifications")

    def mark(row):
        if row["user_id"] != actor.user["id"] or row.get("deliver_at") and parse_time(row["deliver_at"]) > now():
            missing()
        return {**row, "read": True}

    if not await actor.store.change("notifications", actor.tenant_id, key, mark):
        missing()
    return {"read": True}


@router.post("/notifications/read-all")
async def mark_all_read(actor: Current):
    actor.require("notifications")
    rows = [row for row in await available_notices(actor) if not row["read"]]
    for row in rows:
        await actor.store.change("notifications", actor.tenant_id, row["id"], lambda old: {**old, "read": True})
    return {"read_count": len(rows)}


@router.post("/notifications/devices", status_code=201)
async def register_device(payload: Device, actor: Current):
    actor.require("notifications")
    key = "push-" + digest(payload.token)
    await actor.store.ensure("tenant_settings", actor.tenant_id, key, {
        "user_id": actor.user["id"], "token": payload.token, "created_at": stamp(), "kind": "push_device",
    })
    await actor.store.change("tenant_settings", actor.tenant_id, key, lambda row: {**row, "user_id": actor.user["id"]})
    return {"registered": True}


class PublicGymSummary(BaseModel):
    slug: str
    name: str
    logo_url: str | None


@router.get("/public/directory/gyms")
async def public_gym_directory(request: Request) -> list[PublicGymSummary]:
    from .fitness_zone import NAME, SLUG

    store = request.app.state.store
    tenants = await store.find("tenants", PLATFORM)
    gyms = []
    for tenant in tenants:
        if {"public", "memberships"}.issubset(await entitlements(store, tenant)):
            gyms.append(PublicGymSummary(slug=tenant["slug"], name=tenant["name"], logo_url=tenant_logo_url(tenant)))
    # The legacy flyer has its own public route until the workspace is provisioned.
    if not any(tenant["id"] == SLUG for tenant in tenants):
        gyms.append(PublicGymSummary(slug=SLUG, name=NAME, logo_url=None))
    return sorted(gyms, key=lambda gym: (gym.name.casefold(), gym.slug))


@router.get("/public/{slug}")
async def public_workspace(slug: str, request: Request):
    from .fitness_zone import ACCENT, BRANCH, NAME, SLUG, flyer_plans

    store = request.app.state.store
    tenant = await store.get("tenants", PLATFORM, slug)
    if tenant is None and slug == SLUG:
        return {"name": NAME, "accent": ACCENT, "currency": "INR", "branches": [BRANCH],
                "plans": flyer_plans(), "member_features": [], "trial_booking": False, "checkout_available": True}
    features = await entitlements(store, tenant) if tenant else set()
    if "public" not in features:
        missing("This gym’s public catalogue is disabled." if tenant else "Resource not found")
    availability = {
        "trial_booking": slug != SLUG and "crm" in features,
        "checkout_available": {"crm", "memberships", "members"}.issubset(features),
        "member_features": [feature for feature in ("qr", "workouts", "nutrition", "progress", "classes", "trainers", "wellness")
                            if feature in features and feature in ROLE_PERMISSIONS["customer"]],
    }
    redis = request.app.state.redis
    catalogue = await read_catalogue(redis, tenant)
    if catalogue is None:
        catalogue = {
            "name": tenant["name"], "accent": tenant["accent"], "currency": tenant["currency"],
            "branches": [{"id": row["id"], "name": row["name"]} for row in await store.find("branches", slug)],
        }
        await cache_catalogue(redis, tenant, catalogue)
    # Plan availability and prices must agree with checkout immediately after a save.
    plans = [{
        **{k: row[k] for k in ("id", "name", "description", "duration_days", "price_minor")},
        "joining_fee_minor": row.get("joining_fee_minor", 0),
        "collection": row.get("collection"), "term": row.get("term"),
        "duration_months": row.get("duration_months"), "highlights": row.get("highlights", []), "offer": row.get("offer"),
    } for row in await store.find("membership_plans", slug) if not row.get("retired")] if "memberships" in features else []
    return {**catalogue, "logo_url": tenant_logo_url(tenant), "plans": plans, **availability}


class PublicCheckout(Input):
    plan_id: Identifier
    branch_id: Identifier
    name: Label
    contact: Label
    quote_minor: int = Field(ge=0, le=2_000_000_000_000, strict=True)
    request_id: Identifier = Field(max_length=64)


def checkout_member(name, contact, branch_id):
    try:
        email = "@" in contact
        if not email and sum(char.isdigit() for char in contact) < 7:
            raise ValueError()
        return MemberInput(name=name, email=contact if email else "", phone="" if email else contact, branch_id=branch_id)
    except ValueError:
        raise HTTPException(422, "Enter a valid email address or phone number.") from None


@router.post("/public/{slug}/checkout", status_code=201)
async def public_checkout(slug: str, payload: PublicCheckout, request: Request):
    from .auth import login_limit
    from .fitness_zone import BRANCH, SLUG, flyer_plans

    await login_limit(request, "checkout-" + slug)
    checkout_member(payload.name, payload.contact, payload.branch_id)
    store = request.app.state.store
    tenant = await store.get("tenants", PLATFORM, slug)
    key = "checkout-" + payload.request_id
    if tenant:
        if not {"public", "crm", "memberships", "members"}.issubset(await entitlements(store, tenant)):
            missing()
    elif slug != SLUG:
        missing()

    def check_request(existing):
        posted = {"plan_id": payload.plan_id, "branch_id": payload.branch_id, "name": payload.name,
                  "contact": payload.contact, "price_minor": payload.quote_minor}
        if not existing.get("checkout_status") or any(existing.get(field) != value for field, value in posted.items()):
            raise Conflict("This checkout has already been submitted.")
        return {"received": True, "reference": key}

    existing = await store.get("leads", slug, key)
    if existing:
        return check_request(existing)
    if tenant:
        plan = await store.get("membership_plans", slug, payload.plan_id)
        branch = await store.get("branches", slug, payload.branch_id)
        currency = tenant["currency"]
    else:
        plan = next((row for row in flyer_plans() if row["id"] == payload.plan_id), None)
        branch = BRANCH if payload.branch_id == BRANCH["id"] else None
        currency = "INR"
    if not plan or plan.get("retired") or not branch:
        missing("This plan or location is unavailable")
    total = plan["price_minor"] + plan.get("joining_fee_minor", 0)
    if total != payload.quote_minor:
        raise HTTPException(409, "This plan’s price changed. Review the latest total and try again.")
    amount = f"{total // 100}.{total % 100:02d}"
    values = {
        "name": payload.name, "contact": payload.contact, "branch_id": branch["id"],
        "source": "website", "stage": "new", "follow_up": None, "created_at": stamp(),
        "notes": f"Membership checkout: {plan['name']} ({currency} {amount})",
        "plan_id": plan["id"], "price_minor": total, "plan_fee_minor": plan["price_minor"],
        "joining_fee_minor": plan.get("joining_fee_minor", 0), "currency": currency,
        "checkout_status": "pending", "plan_name": plan["name"], "term": plan.get("term"),
        "duration_days": plan["duration_days"], "duration_months": plan.get("duration_months"),
    }
    return check_request(await store.ensure("leads", slug, key, values))


class CheckoutDecision(Input):
    action: Literal["approve", "reject"]
    starts_on: date | None = None
    member_id: Identifier | None = None
    reason: str = Field(default="", max_length=300)


def require_checkout_owner(actor):
    actor.require("memberships")
    actor.require("members")
    if actor.user["role"] != "owner":
        deny()


@router.get("/membership-requests")
async def membership_requests(actor: Current):
    require_checkout_owner(actor)
    today = local_today(actor.tenant)
    leads = await actor.store.find("leads", actor.tenant_id)
    rows = [row for row in leads if row.get("checkout_status") and actor.visible(row)]
    rows.sort(key=lambda row: row["created_at"], reverse=True)
    for row in rows:
        if row["checkout_status"] == "approved":
            state = await actor.store.get("memberships", actor.tenant_id, row["member_id"])
            row["membership"] = next((item for item in membership_records(state, today) if item["id"] == row["id"]), None)
    return {"today": today, "items": rows}


@router.post("/membership-requests/{key}/decision")
async def decide_checkout(key: Identifier, payload: CheckoutDecision, actor: Current):
    require_checkout_owner(actor)
    workspace = actor.tenant_id
    row = await actor.store.get("leads", workspace, key)
    if not row or not row.get("checkout_status") or not actor.visible(row):
        missing()
    today = local_today(actor.tenant)

    if payload.action == "reject":
        def reject(current):
            if current["checkout_status"] == "rejected":
                return current
            if current["checkout_status"] != "pending":
                raise Conflict("This request is already being processed or has been approved.")
            return {**current, "checkout_status": "rejected", "stage": "lost",
                    "decision_reason": payload.reason, "decided_at": stamp(), "decided_by": actor.user["id"]}
        return await actor.store.change("leads", workspace, key, reject)

    if row["checkout_status"] == "approved":
        return row
    if payload.starts_on is None:
        raise HTTPException(422, "Choose a membership start date.")
    if row["checkout_status"] != "approving" and payload.starts_on < today:
        raise HTTPException(422, "Choose today or a future start date.")
    if payload.starts_on.year > today.year + 5:
        raise HTTPException(422, "Choose a start date within the next five years.")
    if payload.member_id:
        member = await actor.member(payload.member_id)
        if member["branch_id"] != row["branch_id"] or member["status"] not in ACTIVE_MEMBER:
            raise HTTPException(422, "Choose an active member at the requested branch.")
    else:
        member = None
    reserved = {"member_id": payload.member_id or key, "starts_on": payload.starts_on.isoformat()}

    def reserve(current):
        status = current["checkout_status"]
        if status == "approved":
            return current
        if status == "pending" or (status == "approving" and current["approval"] == reserved):
            return {**current, "checkout_status": "approving", "approval": reserved}
        raise Conflict("This request already has a different decision.")

    claimed = await actor.store.change("leads", workspace, key, reserve)
    if claimed["checkout_status"] == "approved":
        return claimed
    try:
        if member is None:
            member = await new_member(actor, checkout_member(row["name"], row["contact"], row["branch_id"]), record_id=key)
        await assign_membership(actor, member, {
            "id": row["plan_id"], "name": row["plan_name"], "price_minor": row.get("plan_fee_minor", row["price_minor"]),
            "joining_fee_minor": row.get("joining_fee_minor", 0),
            "duration_days": row["duration_days"], "duration_months": row.get("duration_months"),
        }, payload.starts_on, record_id=key)
    except Conflict:
        state = await actor.store.get("memberships", workspace, reserved["member_id"])
        if not any(item["id"] == key for item in (state or {}).get("records", [])):
            def release(current):
                if current["checkout_status"] != "approving" or current["approval"] != reserved:
                    return current
                return {**current, "checkout_status": "pending", "approval": None}
            await actor.store.change("leads", workspace, key, release)
        raise
    return await actor.store.change("leads", workspace, key, lambda current: {
        **current, "checkout_status": "approved", "stage": "converted", "member_id": member["id"],
        "decided_at": current.get("decided_at") or stamp(), "decided_by": current.get("decided_by") or actor.user["id"],
    })


class PublicTrial(Input):
    name: Label
    contact: Label
    branch_id: Identifier


@router.post("/public/{slug}/trial", status_code=201)
async def public_trial(slug: str, payload: PublicTrial, request: Request):
    from .auth import login_limit
    await login_limit(request, "trial-" + slug)
    store = request.app.state.store
    tenant = await store.get("tenants", PLATFORM, slug)
    if not tenant or not {"public", "crm"}.issubset(await entitlements(store, tenant)):
        missing()
    if not await store.get("branches", slug, payload.branch_id):
        missing()
    await store.add("leads", slug, {
        **payload.model_dump(), "source":"website", "stage":"new",
        "follow_up":None, "notes":"Trial request", "created_at":stamp(),
    })
    return {"received":True}


@router.get("/analytics")
async def analytics(actor: Current, days: int = Query(30, ge=7, le=90), branch: Identifier | None = None):
    from collections import Counter
    from zoneinfo import ZoneInfo

    actor.require("analytics")
    actor.require("attendance")
    if branch:
        await branch_exists(actor, branch)
    hours = Counter()
    weekdays = Counter()
    unique = set()
    durations = []
    visits = 0
    timezone = ZoneInfo(actor.tenant["timezone"])
    today = local_today(actor.tenant)
    since = today - timedelta(days=days - 1)
    for row in await sessions_for(actor):
        if branch and row["branch_id"] != branch:
            continue
        when = parse_time(row["check_in"]).astimezone(timezone)
        if not since <= when.date() <= today:
            continue
        visits += 1
        hours[when.hour] += 1
        weekdays[when.weekday()] += 1
        unique.add(row["member_id"])
        if row["duration_seconds"] is not None:
            durations.append(row["duration_seconds"])
    return {"period_days":days,"starts_on":since,"ends_on":today,"visits":visits,"unique_members":len(unique),
            "hourly":[hours[hour] for hour in range(24)],"weekdays":[weekdays[day] for day in range(7)],
            "busy_hour":hours.most_common(1)[0][0] if hours else None,
            "average_minutes":sum(durations) // (60 * len(durations)) if durations else 0}
