from collections import Counter, defaultdict
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import Field

from .auth import Current, create_phone_user, create_user, reset_phone_user
from .cache import invalidate_catalogue
from .domain import (DEPENDENCIES, FEATURES, OWNER, ROLE_PERMISSIONS, AccountInput, GymPlan, Identifier, Label, Input,
                     OverrideInput, PhoneSetupInput, PlanUpdate, PlatformPlan, RoleInput, StaffInput, SubscriptionInput,
                     TenantInput, TenantUpdate, audit,
                     local_today, missing, resolve_modules, stamp, subscription_available, tenant_logo_url)
from .fitness_zone import SLUG as FITNESS_ZONE, install_flyer_plans
from .operations import create_membership_plan, member_update, public_plan, update_membership_plan
from .store import PLATFORM, Conflict, Store

router = APIRouter(tags=["Workspace configuration"])
RESTRICTED_STAFF_ROLES = {"owner", "superadmin", "platform_support", "platform_finance", "customer",
                          "trial_member", "family_member", "corporate_member"}


async def default_plans(store: Store):
    defaults = [
        ("starter", "Starter", 249900, 250, 1, ["members", "memberships", "attendance", "qr", "notifications", "classes", "equipment"]),
        ("professional", "Professional", 499900, 2000, 5, list(FEATURES)),
        ("business", "Business", 999900, 10000, 20, list(FEATURES)),
        ("enterprise", "Enterprise", 2499900, 100000, 100, list(FEATURES)),
    ]
    for key, name, price, members, branches, features in defaults:
        row = await store.ensure("platform_plans", PLATFORM, key, {
            "name": name, "price_minor": price, "member_limit": members, "branch_limit": branches,
            "features": features, "retired": False, "created_at": stamp(), "nutrition_catalogue_migrated": True,
            "equipment_catalogue_migrated": True,
        })
        needs_equipment = key == "starter" and not row.get("equipment_catalogue_migrated")
        if needs_equipment or not row.get("nutrition_catalogue_migrated"):
            def update_default_features(old):
                enabled = list(old["features"])
                if not old.get("nutrition_catalogue_migrated") and "nutrition" not in enabled and {"workouts", "wellness"}.intersection(enabled):
                    enabled.append("nutrition")
                if needs_equipment and not old.get("equipment_catalogue_migrated") and "equipment" not in enabled:
                    enabled.append("equipment")
                return {**old, "features": enabled, "nutrition_catalogue_migrated": True,
                        "equipment_catalogue_migrated": True}

            await store.change("platform_plans", PLATFORM, key, update_default_features)


async def provision(store: Store, payload: TenantInput, *, demo=False):
    plan = await store.get("platform_plans", PLATFORM, payload.plan_id)
    if not plan or plan["retired"] or plan.get("workspace_id") not in {None, payload.slug}:
        missing("Subscription plan is unavailable")
    tenant = await store.add("tenants", PLATFORM, {
        **payload.model_dump(exclude={"owner_password", "owner_username", "owner_name", "owner_phone", "branch_name", "plan_id"}),
        "status": "provisioning", "created_at": stamp(),
    }, payload.slug)
    await store.ensure("branches", payload.slug, "main", {
        "name": payload.branch_name, "created_at": stamp(),
    })
    await store.ensure("tenant_subscriptions", payload.slug, "current", {
        "plan_id": payload.plan_id, "expires_on": None, "grace_days": 0, "created_at": stamp(),
    })
    setup = None
    if payload.owner_phone:
        _, setup = await create_phone_user(store, payload.slug, payload.owner_phone, payload.owner_name, "owner")
    else:
        await create_user(store, payload.slug, payload.owner_username, ("12345" if demo else payload.owner_password),
                          payload.owner_name, "owner", must_change=not demo, demo=demo)
    if payload.slug == FITNESS_ZONE:
        await install_flyer_plans(store)
    tenant = await store.change("tenants", PLATFORM, tenant["id"], lambda current: {**current, "status": "active"})
    return tenant, setup


def read_platform(actor: Current):
    actor.require("platform" if "platform" in actor.permissions else "platform_read")


async def platform_tenant(actor, tenant_id):
    tenant = await actor.store.get("tenants", PLATFORM, tenant_id)
    if not tenant:
        missing("Gym workspace is unavailable")
    return tenant


def platform_identity(row):
    return {key: value for key, value in row.items() if key != "logo_id"} | {"logo_url": tenant_logo_url(row)}


def count_usage(counts):
    statuses = Counter()
    for row in counts:
        statuses[row["status"]] += row["count"]
    return {"total": statuses.total(), "seats_used": statuses.total() - statuses["archived"],
            "active": statuses["active"], "trial": statuses["trial"], "inactive": statuses["inactive"],
            "suspended": statuses["suspended"], "archived": statuses["archived"]}


async def tenant_access(actor, tenant, plans=None):
    subscription = await actor.store.get("tenant_subscriptions", tenant["id"], "current")
    plan = ((plans.get(subscription["plan_id"]) if plans is not None else
             await actor.store.get("platform_plans", PLATFORM, subscription["plan_id"])) if subscription else None)
    if plan and plan.get("workspace_id") not in {None, tenant["id"]}:
        plan = None
    overrides = await actor.store.find("tenant_feature_overrides", tenant["id"])
    features = resolve_modules(tenant, plan, overrides) if subscription_available(tenant, subscription) else set()
    return subscription, plan, overrides, features


def renews_soon(tenant, subscription):
    expires = (subscription or {}).get("expires_on")
    today = local_today(tenant)
    return bool(expires and today.isoformat() <= expires <= (today+timedelta(days=30)).isoformat()
                and tenant["status"] in {"active", "trial"})


@router.get("/platform/summary")
async def platform_summary(actor: Current):
    read_platform(actor)
    tenants = await actor.store.find("tenants", PLATFORM)
    plans = {row["id"]: row for row in await actor.store.find("platform_plans", PLATFORM)}
    mrr = active_subscriptions = renewals = 0
    for tenant in tenants:
        subscription = await actor.store.get("tenant_subscriptions", tenant["id"], "current")
        if renews_soon(tenant, subscription):
            renewals += 1
        if tenant["status"] == "active" and subscription_available(tenant, subscription):
            active_subscriptions += 1
            mrr += plans.get(subscription["plan_id"], {}).get("price_minor", 0)
    return {
        "tenants": len(tenants), "active": sum(t["status"] == "active" for t in tenants),
        "suspended": sum(t["status"] == "suspended" for t in tenants),
        "trial": sum(t["status"] == "trial" for t in tenants),
        "members": count_usage(await actor.store.member_counts())["seats_used"],
        "active_subscriptions": active_subscriptions, "contracted_mrr_minor": mrr, "renewals": renewals,
    }


@router.get("/platform/tenants")
async def tenants(actor: Current):
    read_platform(actor)
    counts = defaultdict(list)
    for row in await actor.store.member_counts():
        counts[row["tenant_id"]].append(row)
    plans = {row["id"]: row for row in await actor.store.find("platform_plans", PLATFORM)}
    directory = []
    for tenant in await actor.store.find("tenants", PLATFORM):
        subscription = await actor.store.get("tenant_subscriptions", tenant["id"], "current")
        plan = plans.get((subscription or {}).get("plan_id"))
        directory.append({**platform_identity(tenant), "usage": count_usage(counts[tenant["id"]]),
                          "subscription": subscription, "plan_name": (plan or {}).get("name"),
                          "member_limit": (plan or {}).get("member_limit"),
                          "renewal_due": renews_soon(tenant, subscription)})
    return sorted(directory, key=lambda row: row["name"].casefold())


@router.post("/platform/tenants", status_code=201)
async def new_tenant(payload: TenantInput, actor: Current):
    actor.require("platform")
    result, setup = await provision(actor.store, payload)
    await audit(actor.store, result["id"], actor.user["id"], "tenant.created", result["id"], actor_workspace=actor.tenant_id)
    return platform_identity(result) | ({"login_setup": setup} if setup else {})


@router.get("/platform/tenants/{tenant_id}")
async def tenant_detail(tenant_id: str, actor: Current):
    read_platform(actor)
    row = await platform_tenant(actor, tenant_id)
    subscription, plan, overrides, features = await tenant_access(actor, row)
    counts = await actor.store.member_counts(tenant_id)
    branches = await actor.store.find("branches", tenant_id)
    return {**platform_identity(row), "features": sorted(features), "subscription": subscription,
            "plan_name": (plan or {}).get("name"), "member_limit": (plan or {}).get("member_limit"),
            "branch_limit": (plan or {}).get("branch_limit"), "included_features": (plan or {}).get("features", []),
            "overrides": {item["id"]: {"enabled": item["enabled"], "expires_on": item.get("expires_on")} for item in overrides},
            "module_dependencies": DEPENDENCIES, "usage": count_usage(counts),
            "access_available": subscription_available(row, subscription), "today": local_today(row).isoformat(),
            "branches": [{**branch, "usage": count_usage([item for item in counts if item["branch_id"] == branch["id"]])}
                         for branch in branches]}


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
    await audit(actor.store, tenant_id, actor.user["id"], "tenant.updated", tenant_id, actor_workspace=actor.tenant_id,
                **payload.model_dump(exclude_none=True))
    return platform_identity(row)


@router.put("/platform/tenants/{tenant_id}/subscription")
async def set_subscription(tenant_id: str, payload: SubscriptionInput, actor: Current):
    actor.require("platform" if "platform" in actor.permissions else "platform_billing")
    if not await actor.store.get("tenants", PLATFORM, tenant_id):
        missing()
    plan = await actor.store.get("platform_plans", PLATFORM, payload.plan_id)
    if not plan or plan["retired"] or plan.get("workspace_id") not in {None, tenant_id}:
        missing("Subscription plan is unavailable")
    update = payload.model_dump(mode="json")
    row = await actor.store.change("tenant_subscriptions", tenant_id, "current", lambda old: {**old, **update})
    if not row:
        missing("Workspace subscription does not exist")
    await audit(actor.store, tenant_id, actor.user["id"], "subscription.updated", tenant_id, actor_workspace=actor.tenant_id, **update)
    return row


@router.put("/platform/tenants/{tenant_id}/features/{feature}")
async def set_feature(tenant_id: str, feature: str, payload: OverrideInput, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    if feature not in FEATURES:
        missing()
    if payload.expires_on and payload.expires_on < local_today(tenant):
        raise HTTPException(422, "Use an expiry date from today onward")
    data = payload.model_dump(mode="json")
    await actor.store.ensure("tenant_feature_overrides", tenant_id, feature, {**data, "created_at": stamp()})
    row = await actor.store.change("tenant_feature_overrides", tenant_id, feature, lambda previous: {**previous, **data})
    await audit(actor.store, tenant_id, actor.user["id"], "entitlement.changed", feature, actor_workspace=actor.tenant_id, **data)
    return row


@router.get("/platform/plans")
async def plans(actor: Current):
    read_platform(actor)
    return await actor.store.find("platform_plans", PLATFORM)


@router.delete("/platform/tenants/{tenant_id}/features/{feature}", status_code=204)
async def reset_feature(tenant_id: str, feature: str, actor: Current):
    actor.require("platform")
    await platform_tenant(actor, tenant_id)
    if feature not in FEATURES:
        missing()
    if await actor.store.delete("tenant_feature_overrides", tenant_id, feature):
        await audit(actor.store, tenant_id, actor.user["id"], "entitlement.reset", feature, actor_workspace=actor.tenant_id)


@router.get("/platform/modules")
async def module_directory(actor: Current):
    read_platform(actor)
    plans = {row["id"]: row for row in await actor.store.find("platform_plans", PLATFORM)}
    result = []
    for tenant in sorted(await actor.store.find("tenants", PLATFORM), key=lambda item: item["name"].casefold()):
        _, plan, overrides, features = await tenant_access(actor, tenant, plans)
        today = local_today(tenant).isoformat()
        result.append({"id": tenant["id"], "name": tenant["name"], "status": tenant["status"],
                       "included": (plan or {}).get("features", []), "features": sorted(features),
                       "overrides": {item["id"]: item["enabled"] for item in overrides
                                     if not item.get("expires_on") or item["expires_on"] >= today}})
    return result


@router.get("/platform/activity")
async def platform_activity(actor: Current, workspace: Identifier | None = None, q: str = Query("", max_length=100),
                            offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=100)):
    read_platform(actor)
    filters = {"workspace_id": workspace} if workspace else {}
    rows = await actor.store.find("audit_logs", PLATFORM, **filters)
    query = q.casefold().strip()
    rows = [row for row in rows if row.get("workspace_id") and query in
            " ".join(row[field] for field in ("action", "workspace_id", "subject_id", "actor_id")).casefold()]
    rows.sort(key=lambda row: (row["created_at"], row["id"]), reverse=True)
    return {"items": [{**{field: row[field] for field in ("id", "workspace_id", "action", "subject_id", "actor_id", "created_at")},
                       "reason": row["details"].get("reason")}
                      for row in rows[offset:offset+limit]], "total": len(rows)}


@router.get("/platform/tenants/{tenant_id}/membership-plans")
async def tenant_membership_plans(tenant_id: Identifier, actor: Current):
    read_platform(actor)
    await platform_tenant(actor, tenant_id)
    return [public_plan(row) for row in await actor.store.find("membership_plans", tenant_id)]


@router.get("/platform/tenants/{tenant_id}/members")
async def tenant_members(tenant_id: Identifier, actor: Current, q: str = Query("", max_length=100),
                         status: Identifier | None = None, branch: Identifier | None = None,
                         offset: int = Query(0, ge=0), limit: int = Query(10, ge=1, le=100)):
    read_platform(actor)
    await platform_tenant(actor, tenant_id)
    filters = {}
    if status:
        filters["status"] = status
    if branch:
        filters["branch_id"] = branch
    query = q.strip().casefold()
    rows = [row for row in await actor.store.find("members", tenant_id, **filters) if query in row["name"].casefold()]
    rows.sort(key=lambda row: (row["name"].casefold(), row["id"]))
    fields = ("id", "name", "status", "joined_on", "branch_id", "version")
    return {"items": [{field: row[field] for field in fields} for row in rows[offset:offset+limit]], "total": len(rows)}


class PlatformMemberAccess(Input):
    action: Literal["deactivate", "reactivate", "archive", "restore", "suspend"]
    version: int = Field(ge=1)
    reason: Label


@router.patch("/platform/tenants/{tenant_id}/members/{key}/access")
async def tenant_member_access(tenant_id: Identifier, key: Identifier, payload: PlatformMemberAccess, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    if payload.action == "restore":
        _, plan, _, _ = await tenant_access(actor, tenant)
        usage = count_usage(await actor.store.member_counts(tenant_id))
        if not plan or usage["seats_used"] >= plan["member_limit"]:
            raise Conflict("Member limit reached")

    def update(old):
        if old["version"] != payload.version:
            raise Conflict("This member changed. Refresh the directory and try again.")
        if (old["status"] == "archived") != (payload.action == "restore"):
            raise Conflict("Archived members must be restored before their access can be changed")
        statuses = {"deactivate":"inactive", "reactivate":"active", "archive":"archived", "suspend":"suspended",
                    "restore":old.get("status_before_archive", "inactive")}
        return member_update(old, {"status": statuses[payload.action]})

    row = await actor.store.change("members", tenant_id, key, update)
    if not row:
        missing("Member is unavailable in this gym")
    await audit(actor.store, tenant_id, actor.user["id"], "member.access_updated", key, actor_workspace=actor.tenant_id,
                status=row["status"], operation=payload.action, reason=payload.reason)
    return {"id": row["id"], "status": row["status"], "version": row["version"]}


class WorkspaceOwner(AccountInput):
    name: Label


@router.get("/platform/tenants/{tenant_id}/owners")
async def tenant_owners(tenant_id: Identifier, actor: Current):
    actor.require("platform")
    await platform_tenant(actor, tenant_id)
    rows = await actor.store.find("users", tenant_id, role="owner")
    return [{field: row[field] for field in ("id", "name", "username", "must_change_password")} |
            {"phone": row.get("login_phone"), "phone_setup_available": not row["demo"]} for row in rows]


@router.post("/platform/tenants/{tenant_id}/owners", status_code=201)
async def add_tenant_owner(tenant_id: Identifier, payload: WorkspaceOwner, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    if tenant["status"] == "provisioning":
        raise Conflict("Workspace provisioning is incomplete")
    setup = None
    if payload.phone:
        user, setup = await create_phone_user(actor.store, tenant_id, payload.phone, payload.name, "owner")
    else:
        user = await create_user(actor.store, tenant_id, payload.username, payload.password, payload.name, "owner", must_change=True)
    await audit(actor.store, tenant_id, actor.user["id"], "tenant.owner_added", user["id"], actor_workspace=actor.tenant_id)
    return {field: user[field] for field in ("id", "name", "username", "must_change_password")} | ({"login_setup": setup} if setup else {})


@router.post("/platform/tenants/{tenant_id}/owners/{user_id}/phone-setup")
async def owner_phone_setup(tenant_id: Identifier, user_id: Identifier, payload: PhoneSetupInput, actor: Current):
    actor.require("platform")
    await platform_tenant(actor, tenant_id)
    user = await actor.store.get("users", tenant_id, user_id)
    if not user or user["role"] != "owner":
        missing("Owner account is unavailable")
    setup = await reset_phone_user(actor.store, user, payload.phone)
    await audit(actor.store, tenant_id, actor.user["id"], "tenant.owner_phone_setup_issued", user_id,
                actor_workspace=actor.tenant_id)
    return {"login_setup": setup}


@router.post("/platform/tenants/{tenant_id}/membership-plans", status_code=201)
async def add_tenant_membership_plan(tenant_id: Identifier, payload: GymPlan, request: Request, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    return await create_membership_plan(actor, tenant, payload, request, actor_workspace=actor.tenant_id)


@router.patch("/platform/tenants/{tenant_id}/membership-plans/{key}")
async def update_tenant_membership_plan(tenant_id: Identifier, key: Identifier, payload: PlanUpdate, request: Request, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    return await update_membership_plan(actor, tenant, key, payload, request, actor_workspace=actor.tenant_id)


@router.put("/platform/plans/{key}")
async def put_plan(key: str, payload: PlatformPlan, actor: Current):
    actor.require("platform")
    if not key or len(key) > 48 or not key.replace("-", "").isalnum() or set(payload.features) - FEATURES.keys():
        raise HTTPException(422, "Invalid plan code or feature list")
    if payload.workspace_id:
        await platform_tenant(actor, payload.workspace_id)
    values = payload.model_dump()
    await actor.store.ensure("platform_plans", PLATFORM, key, {**values, "created_at": stamp()})

    def update(row):
        if row.get("workspace_id") != payload.workspace_id:
            raise Conflict("Plan scope is fixed. Create a new plan for a different workspace.")
        return {**row, **values}

    row = await actor.store.change("platform_plans", PLATFORM, key, update)
    await audit(actor.store, payload.workspace_id or PLATFORM, actor.user["id"], "platform_plan.saved", key, actor_workspace=actor.tenant_id)
    return row


class BranchInput(Input):
    name: Label


@router.post("/platform/tenants/{tenant_id}/branches", status_code=201)
async def add_tenant_branch(tenant_id: Identifier, payload: BranchInput, request: Request, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    branch = await create_branch(actor, tenant, payload, request)
    await audit(actor.store, tenant_id, actor.user["id"], "branch.created", branch["id"], actor_workspace=actor.tenant_id)
    return branch


@router.patch("/platform/tenants/{tenant_id}/branches/{key}")
async def edit_tenant_branch(tenant_id: Identifier, key: Identifier, payload: BranchInput, request: Request, actor: Current):
    actor.require("platform")
    tenant = await platform_tenant(actor, tenant_id)
    branch = await actor.store.change("branches", tenant_id, key, lambda row: {**row, "name": payload.name})
    if not branch:
        missing("Branch is unavailable")
    await invalidate_catalogue(request.app.state.redis, tenant)
    await audit(actor.store, tenant_id, actor.user["id"], "branch.updated", key, actor_workspace=actor.tenant_id)
    return branch


@router.get("/branches")
async def branches(actor: Current):
    actor.require("dashboard")
    allowed = actor.user["branch_ids"]
    return [row for row in await actor.store.find("branches", actor.tenant_id) if not allowed or row["id"] in allowed]


@router.post("/branches", status_code=201)
async def add_branch(payload: BranchInput, actor: Current, request: Request):
    actor.require("settings")
    return await create_branch(actor, actor.tenant, payload, request)


async def create_branch(actor, tenant, payload, request):
    _, plan, _, _ = await tenant_access(actor, tenant)
    if not plan or len(await actor.store.find("branches", tenant["id"])) >= plan["branch_limit"]:
        raise Conflict("Branch limit reached")
    branch = await actor.store.add("branches", tenant["id"], {"name": payload.name, "created_at": stamp()})
    await invalidate_catalogue(request.app.state.redis, tenant)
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
    return [{k: row[k] for k in ("id", "name", "username", "role", "branch_ids")} |
            {"phone": row.get("login_phone"),
             "phone_setup_available": not row["demo"] and row["role"] not in RESTRICTED_STAFF_ROLES}
            for row in await actor.store.find("users", actor.tenant_id) if row["member_id"] is None]


@router.post("/staff", status_code=201)
async def staff_add(payload: StaffInput, actor: Current):
    actor.require("manage_roles")
    if payload.role in RESTRICTED_STAFF_ROLES or (payload.role not in ROLE_PERMISSIONS and
                                                 not await actor.store.get("roles", actor.tenant_id, payload.role)):
        raise HTTPException(422, "Invalid staff role")
    for key in payload.branch_ids:
        if not await actor.store.get("branches", actor.tenant_id, key):
            missing("Branch is unavailable")
    setup = None
    if payload.phone:
        user, setup = await create_phone_user(actor.store, actor.tenant_id, payload.phone, payload.name,
                                             payload.role, branches=payload.branch_ids)
    else:
        user = await create_user(actor.store, actor.tenant_id, payload.username, payload.password, payload.name,
                                 payload.role, branches=payload.branch_ids, must_change=True)
    return {k: user[k] for k in ("id", "name", "username", "role", "branch_ids")} | ({"login_setup": setup} if setup else {})


@router.post("/staff/{user_id}/phone-setup")
async def staff_phone_setup(user_id: Identifier, payload: PhoneSetupInput, actor: Current):
    actor.require("manage_roles")
    user = await actor.store.get("users", actor.tenant_id, user_id)
    if not user or user["member_id"] is not None or user["role"] in RESTRICTED_STAFF_ROLES:
        missing("Staff account is unavailable")
    setup = await reset_phone_user(actor.store, user, payload.phone)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "staff.phone_setup_issued", user_id)
    return {"login_setup": setup}

