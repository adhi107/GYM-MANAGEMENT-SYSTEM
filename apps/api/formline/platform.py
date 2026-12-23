from fastapi import APIRouter, HTTPException, Request

from .auth import Current, create_user
from .cache import invalidate_catalogue
from .domain import (FEATURES, OWNER, ROLE_PERMISSIONS, Label, Input, OverrideInput, PlatformPlan,
                     RoleInput, StaffInput, SubscriptionInput, TenantInput, TenantUpdate, audit,
                     entitlements, missing, stamp)
from .fitness_zone import SLUG as FITNESS_ZONE, install_flyer_plans
from .store import PLATFORM, Conflict, Store

router = APIRouter(tags=["Workspace configuration"])


async def default_plans(store: Store):
    defaults = [
        ("starter", "Starter", 249900, 250, 1, ["members", "memberships", "attendance", "qr", "notifications", "classes"]),
        ("professional", "Professional", 499900, 2000, 5, list(FEATURES)),
        ("business", "Business", 999900, 10000, 20, list(FEATURES)),
        ("enterprise", "Enterprise", 2499900, 100000, 100, list(FEATURES)),
    ]
    for key, name, price, members, branches, features in defaults:
        await store.ensure("platform_plans", PLATFORM, key, {
            "name": name, "price_minor": price, "member_limit": members, "branch_limit": branches,
            "features": features, "retired": False, "created_at": stamp(),
        })


async def provision(store: Store, payload: TenantInput, *, demo=False):
    plan = await store.get("platform_plans", PLATFORM, payload.plan_id)
    if not plan or plan["retired"]:
        missing("Subscription plan is unavailable")
    tenant = await store.add("tenants", PLATFORM, {
        **payload.model_dump(exclude={"owner_password", "owner_username", "owner_name", "branch_name", "plan_id"}),
        "status": "provisioning", "created_at": stamp(),
    }, payload.slug)
    await store.ensure("branches", payload.slug, "main", {
        "name": payload.branch_name, "created_at": stamp(),
    })
    await store.ensure("tenant_subscriptions", payload.slug, "current", {
        "plan_id": payload.plan_id, "expires_on": None, "grace_days": 0, "created_at": stamp(),
    })
    await create_user(store, payload.slug, payload.owner_username, ("12345" if demo else payload.owner_password),
                      payload.owner_name, "owner", must_change=not demo, demo=demo)
    if payload.slug == FITNESS_ZONE:
        await install_flyer_plans(store)
    return await store.change("tenants", PLATFORM, tenant["id"], lambda current: {**current, "status": "active"})


def read_platform(actor: Current):
    actor.require("platform" if "platform" in actor.permissions else "platform_read")


@router.get("/platform/summary")
async def platform_summary(actor: Current):
    read_platform(actor)
    tenants = await actor.store.find("tenants", PLATFORM)
    plans = {row["id"]: row for row in await actor.store.find("platform_plans", PLATFORM)}
    member_count = mrr = active_subscriptions = 0
    for tenant in tenants:
        member_count += sum(m["status"] != "archived" for m in await actor.store.find("members", tenant["id"]))
        subscription = await actor.store.get("tenant_subscriptions", tenant["id"], "current")
        if subscription and tenant["status"] == "active" and await entitlements(actor.store, tenant):
            active_subscriptions += 1
            mrr += plans.get(subscription["plan_id"], {}).get("price_minor", 0)
    return {
        "tenants": len(tenants), "active": sum(t["status"] == "active" for t in tenants),
        "suspended": sum(t["status"] == "suspended" for t in tenants),
        "trial": sum(t["status"] == "trial" for t in tenants), "members": member_count,
        "active_subscriptions": active_subscriptions, "contracted_mrr_minor": mrr,
    }


@router.get("/platform/tenants")
async def tenants(actor: Current):
    read_platform(actor)
    return sorted(await actor.store.find("tenants", PLATFORM), key=lambda row: row["name"].casefold())


@router.post("/platform/tenants", status_code=201)
async def new_tenant(payload: TenantInput, actor: Current):
    actor.require("platform")
    result = await provision(actor.store, payload)
    await audit(actor.store, result["id"], actor.user["id"], "tenant.created", result["id"])
    return result


@router.get("/platform/tenants/{tenant_id}")
async def tenant_detail(tenant_id: str, actor: Current):
    read_platform(actor)
    row = await actor.store.get("tenants", PLATFORM, tenant_id)
    if not row:
        missing()
    return {**row, "features": sorted(await entitlements(actor.store, row)),
            "subscription": await actor.store.get("tenant_subscriptions", tenant_id, "current"),
            "branches": await actor.store.find("branches", tenant_id)}


@router.patch("/platform/tenants/{tenant_id}")
async def tenant_change(tenant_id: str, payload: TenantUpdate, actor: Current):
    actor.require("platform")

    def apply(row):
        if row["status"] == "provisioning":
            raise Conflict("Workspace provisioning is incomplete")
        return {**row, **payload.model_dump(exclude_none=True)}

    row = await actor.store.change("tenants", PLATFORM, tenant_id, apply)
    if not row:
        missing()
    await audit(actor.store, tenant_id, actor.user["id"], "tenant.updated", tenant_id, **payload.model_dump(exclude_none=True))
    return row


@router.put("/platform/tenants/{tenant_id}/subscription")
async def set_subscription(tenant_id: str, payload: SubscriptionInput, actor: Current):
    actor.require("platform" if "platform" in actor.permissions else "platform_billing")
    if not await actor.store.get("tenants", PLATFORM, tenant_id):
        missing()
    plan = await actor.store.get("platform_plans", PLATFORM, payload.plan_id)
    if not plan or plan["retired"]:
        missing("Subscription plan is unavailable")
    update = payload.model_dump(mode="json")
    row = await actor.store.change("tenant_subscriptions", tenant_id, "current", lambda old: {**old, **update})
    if not row:
        missing("Workspace subscription does not exist")
    await audit(actor.store, tenant_id, actor.user["id"], "subscription.updated", tenant_id, **update)
    return row


@router.put("/platform/tenants/{tenant_id}/features/{feature}")
async def set_feature(tenant_id: str, feature: str, payload: OverrideInput, actor: Current):
    actor.require("platform")
    if feature not in FEATURES or not await actor.store.get("tenants", PLATFORM, tenant_id):
        missing()
    data = payload.model_dump(mode="json")
    await actor.store.ensure("tenant_feature_overrides", tenant_id, feature, {**data, "created_at": stamp()})
    row = await actor.store.change("tenant_feature_overrides", tenant_id, feature, lambda previous: {**previous, **data})
    await audit(actor.store, tenant_id, actor.user["id"], "entitlement.changed", feature, **data)
    return row


@router.get("/platform/plans")
async def plans(actor: Current):
    read_platform(actor)
    return await actor.store.find("platform_plans", PLATFORM)


@router.put("/platform/plans/{key}")
async def put_plan(key: str, payload: PlatformPlan, actor: Current):
    actor.require("platform")
    if not key or len(key) > 48 or not key.replace("-", "").isalnum() or set(payload.features) - FEATURES.keys():
        raise HTTPException(422, "Invalid plan code or feature list")
    values = payload.model_dump()
    await actor.store.ensure("platform_plans", PLATFORM, key, {**values, "created_at": stamp()})
    return await actor.store.change("platform_plans", PLATFORM, key, lambda row: {**row, **values})


class BranchInput(Input):
    name: Label


@router.get("/branches")
async def branches(actor: Current):
    actor.require("dashboard")
    allowed = actor.user["branch_ids"]
    return [row for row in await actor.store.find("branches", actor.tenant_id) if not allowed or row["id"] in allowed]


@router.post("/branches", status_code=201)
async def add_branch(payload: BranchInput, actor: Current, request: Request):
    actor.require("settings")
    subscription = await actor.store.get("tenant_subscriptions", actor.tenant_id, "current")
    plan = await actor.store.get("platform_plans", PLATFORM, subscription["plan_id"])
    if len(await actor.store.find("branches", actor.tenant_id)) >= plan["branch_limit"]:
        raise Conflict("Branch limit reached")
    branch = await actor.store.add("branches", actor.tenant_id, {"name": payload.name, "created_at": stamp()})
    await invalidate_catalogue(request.app.state.redis, actor.tenant)
    return branch


@router.get("/roles")
async def role_list(actor: Current):
    actor.require("manage_roles")
    return {
        "defaults": {key: sorted(perms) for key, perms in ROLE_PERMISSIONS.items() if "platform" not in key and key != "superadmin"},
        "custom": await actor.store.find("roles", actor.tenant_id),
    }


@router.post("/roles", status_code=201)
async def role_add(payload: RoleInput, actor: Current):
    actor.require("manage_roles")
    if set(payload.permissions) - (OWNER - {"manage_roles", "settings", "progress", "wellness"}):
        raise HTTPException(422, "Invalid custom role permissions")
    return await actor.store.add("roles", actor.tenant_id, {**payload.model_dump(), "created_at": stamp()})


@router.get("/staff")
async def staff_list(actor: Current):
    actor.require("manage_roles")
    return [{k: row[k] for k in ("id", "name", "username", "role", "branch_ids")}
            for row in await actor.store.find("users", actor.tenant_id) if row["member_id"] is None]


@router.post("/staff", status_code=201)
async def staff_add(payload: StaffInput, actor: Current):
    actor.require("manage_roles")
    restricted = {"owner", "superadmin", "platform_support", "platform_finance", "customer",
                  "trial_member", "family_member", "corporate_member"}
    if payload.role in restricted or (payload.role not in ROLE_PERMISSIONS and
                                       not await actor.store.get("roles", actor.tenant_id, payload.role)):
        raise HTTPException(422, "Invalid staff role")
    for key in payload.branch_ids:
        if not await actor.store.get("branches", actor.tenant_id, key):
            missing("Branch is unavailable")
    user = await create_user(actor.store, actor.tenant_id, payload.username, payload.password, payload.name,
                             payload.role, branches=payload.branch_ids, must_change=True)
    return {k: user[k] for k in ("id", "name", "username", "role", "branch_ids")}

