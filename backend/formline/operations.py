import csv
import io
from calendar import monthrange
from datetime import date, datetime, time, timedelta
from urllib.parse import urlencode
from uuid import NAMESPACE_URL, uuid4, uuid5
from zoneinfo import ZoneInfo

import jwt
import qrcode
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import Field, ValidationError

from .auth import Current, create_phone_user, create_user, reset_phone_user, sign, verify
from .cache import invalidate_catalogue
from .in_app import class_notices
from .domain import (ACTIVE_MEMBER, AttendanceInput, ClassCancellation, ClassInput, ClassUpdate, CorrectionInput, FreezeInput, GymPlan, Identifier, Input,
                     MeasurementInput, MemberInput, MemberPatch, MembershipInput, PhoneSetupInput, PlanPresentation,
                     PlanUpdate, WorkoutInput, attendance_seconds, audit, deny, local_today, missing, mobile_number,
                     now, parse_time, stamp)
from .store import PLATFORM, Conflict, Doc

router = APIRouter(tags=["Gym operations"])
UNITS = {"weight": "kg", "height": "cm", "waist": "cm", "chest": "cm", "arm": "cm", "hip": "cm",
         "thigh": "cm", "body_fat": "%", "muscle_mass": "kg", "heart_rate": "bpm"}


async def branch_exists(actor, key):
    actor.branch(key)
    if not await actor.store.get("branches", actor.tenant_id, key):
        missing("Branch is unavailable")


async def ensure_member_capacity(actor):
    subscription = await actor.store.get("tenant_subscriptions", actor.tenant_id, "current")
    plan = await actor.store.get("platform_plans", PLATFORM, subscription["plan_id"])
    if sum(row["status"] != "archived" for row in await actor.store.find("members", actor.tenant_id)) >= plan["member_limit"]:
        raise Conflict("Member limit reached")


async def scoped_members(actor, *, archived=False):
    rows = await actor.store.find("members", actor.tenant_id)
    return [row for row in rows if actor.visible(row) and (row["status"] == "archived") == archived
            and (not actor.coach or row.get("trainer_id") == actor.user["id"])]


async def assignment_candidates(actor, q, branch, offset, limit):
    if branch:
        await branch_exists(actor, branch)
    query = q.casefold()
    rows = [row for row in await scoped_members(actor) if row["status"] in ACTIVE_MEMBER
            and (not branch or row["branch_id"] == branch) and query in row["name"].casefold()]
    rows.sort(key=lambda row: (row["name"].casefold(), row["id"]))
    return {"items": [{field: row[field] for field in ("id", "name", "branch_id")}
                      for row in rows[offset:offset + limit]], "total": len(rows)}


async def new_member(actor, payload: MemberInput, record_id=None):
    if actor.customer or actor.coach:
        deny()
    await branch_exists(actor, payload.branch_id)
    if record_id:
        existing = await actor.store.get("members", actor.tenant_id, record_id)
        if existing:
            return actor.public_member(existing)
    if payload.trainer_id:
        trainer = await actor.store.get("users", actor.tenant_id, payload.trainer_id)
        if (not trainer or trainer["role"] not in {"trainer", "coach", "nutrition"}
                or (trainer["branch_ids"] and payload.branch_id not in trainer["branch_ids"])):
            missing("Trainer is unavailable")
    if bool(payload.username) != bool(payload.password):
        raise HTTPException(422, "Provide both a username and a temporary password")
    if payload.phone_login and (payload.username or payload.status not in ACTIVE_MEMBER):
        raise HTTPException(422, "Mobile sign-in is available for active or trial members without other sign-in details")
    try:
        phone = mobile_number(payload.phone) if payload.phone_login else None
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    await ensure_member_capacity(actor)
    if payload.email:
        existing = await actor.store.find("members", actor.tenant_id, email=payload.email)
        if existing and not any(row["id"] == record_id for row in existing):
            raise Conflict("A member with this email already exists")
    if payload.username and await actor.store.get("users", actor.tenant_id, payload.username.casefold()):
        raise Conflict("Username is already in use")
    key = record_id or uuid4().hex
    data = payload.model_dump(mode="json", exclude={"username", "password", "phone_login"})
    data["joined_on"] = (payload.joined_on or local_today(actor.tenant)).isoformat()
    data["created_at"] = stamp()
    setup = None
    account = None
    if phone:
        account, setup = await create_phone_user(actor.store, actor.tenant_id, phone, payload.name, "customer",
                                                 member_id=key, branches=[payload.branch_id], email=payload.email or None)
    elif payload.username:
        account = await create_user(actor.store, actor.tenant_id, payload.username, payload.password, payload.name,
                                    "customer", member_id=key, branches=[payload.branch_id], must_change=True, email=payload.email or None)
    try:
        member = (await actor.store.ensure("members", actor.tenant_id, key, data) if record_id else
                  await actor.store.add("members", actor.tenant_id, data, key))
    except Exception:
        if account and not await actor.store.get("members", actor.tenant_id, key):
            await actor.store.delete("users", actor.tenant_id, account["id"])
        raise
    if payload.progress_consent:
        await audit(actor.store, actor.tenant_id, actor.user["id"], "consent.recorded", key, progress=True)
    return actor.public_member(member) | ({"login_setup": setup} if setup else {})


async def filtered_members(actor, q, branch, status, joined_from, joined_through):
    if status == "archived" and (actor.customer or actor.coach):
        deny()
    query = q.casefold()
    if branch:
        await branch_exists(actor, branch)
    rows = [row for row in await scoped_members(actor, archived=status == "archived")
            if (not branch or row["branch_id"] == branch)
            and (not status or row["status"] == status or status == "paused" and row["status"] in {"inactive", "suspended"})
            and (not joined_from or row["joined_on"] >= joined_from.isoformat())
            and (not joined_through or row["joined_on"] <= joined_through.isoformat())
            and any(query in str(row.get(key, "")).casefold() for key in ("name", "email", "phone", "id"))]
    return sorted(rows, key=lambda row: (row["name"].casefold(), row["id"]))


@router.get("/members")
async def members(actor: Current, q: str = Query("", max_length=100), branch: Identifier | None = None,
                  status: str | None = None, joined_from: date | None = None, joined_through: date | None = None,
                  engagement: str | None = None,
                  offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200)):
    actor.require("members")
    rows = await filtered_members(actor, q, branch, status, joined_from, joined_through)
    if engagement == "no-visit-14":
        actor.require("attendance")
        quiet_ids = members_without_visits(rows, await sessions_for(actor), actor.tenant, branch)
        rows = [row for row in rows if row["id"] in quiet_ids]
    return {"items": [actor.public_member(row) for row in rows[offset:offset + limit]], "total": len(rows)}


@router.post("/members", status_code=201)
async def member_create(payload: MemberInput, actor: Current):
    actor.require("members")
    row = await new_member(actor, payload)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "member.created", row["id"])
    return row


@router.post("/members/{member_id}/phone-setup")
async def member_phone_setup(member_id: Identifier, payload: PhoneSetupInput, actor: Current):
    actor.require("manage_roles")
    actor.require("members")
    member = await actor.member(member_id)
    if member["status"] not in ACTIVE_MEMBER:
        raise Conflict("Activate the member before setting up sign-in")
    users = await actor.store.find("users", actor.tenant_id, member_id=member_id)
    if len(users) > 1:
        raise Conflict("Multiple accounts are linked to this member")
    if users:
        setup = await reset_phone_user(actor.store, users[0], payload.phone)
    else:
        _, setup = await create_phone_user(actor.store, actor.tenant_id, payload.phone, member["name"], "customer",
                                           member_id=member_id, branches=[member["branch_id"]], email=member.get("email") or None)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "member.phone_setup_issued", member_id)
    return {"login_setup": setup}


def csv_cell(value):
    value = "" if value is None else str(value)
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")) else value


@router.get("/members/export")
async def members_export(actor: Current, q: str = Query("", max_length=100), branch: Identifier | None = None,
                         status: str | None = None, joined_from: date | None = None, joined_through: date | None = None,
                         engagement: str | None = None):
    actor.require("exports")
    actor.require("members")
    output = io.StringIO()
    headers = ["id", "name", "email", "phone", "status", "branch_id", "joined_on"]
    writer = csv.writer(output)
    writer.writerow(headers)
    rows = await filtered_members(actor, q, branch, status, joined_from, joined_through)
    if engagement == "no-visit-14":
        actor.require("attendance")
        quiet_ids = members_without_visits(rows, await sessions_for(actor), actor.tenant, branch)
        rows = [row for row in rows if row["id"] in quiet_ids]
    for row in rows:
        writer.writerow([csv_cell(row.get(key)) for key in headers])
    await audit(actor.store, actor.tenant_id, actor.user["id"], "members.exported", "members")
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="members.csv"'})


class MemberCsv(Input):
    csv_text: str = Field(min_length=1, max_length=500000)


@router.post("/members/import")
async def members_import(payload: MemberCsv, actor: Current):
    actor.require("members")
    if actor.customer or actor.coach:
        deny()
    reader = csv.DictReader(io.StringIO(payload.csv_text.lstrip("\ufeff")))
    supported = {"name", "email", "phone", "branch_id", "joined_on"}
    headers = reader.fieldnames
    if not headers or "name" not in headers or set(headers) - supported or len(headers) != len(set(headers)):
        raise HTTPException(422, "CSV requires a name column and supports email, phone, branch_id and joined_on")
    try:
        entries = list(reader)
    except csv.Error as error:
        raise HTTPException(422, "Invalid CSV file") from error
    if len(entries) > 500:
        raise HTTPException(422, "Upload at most 500 member records per file")
    imported = 0
    rejected = []
    for index, row in enumerate(entries, 2):
        if None in row:
            rejected.append({"row": index, "message": "Unexpected extra column"})
            continue
        try:
            await new_member(actor, MemberInput(**{k: v for k, v in row.items() if v}))
        except ValidationError as error:
            first = error.errors()[0]
            rejected.append({"row": index, "message": ".".join(map(str,first["loc"])) + ": " + first["msg"]})
        except (HTTPException, Conflict) as error:
            rejected.append({"row": index, "message": error.detail if isinstance(error, HTTPException) else str(error)})
        else:
            imported += 1
    await audit(actor.store,actor.tenant_id,actor.user["id"],"members.imported","members",
                imported=imported,rejected=len(rejected))
    return {"imported":imported,"rejected":rejected}

@router.get("/members/{member_id}")
async def member_get(member_id: str, actor: Current):
    actor.require("members")
    return actor.public_member(await actor.member(member_id))


def member_update(old, data):
    status = data.get("status", old["status"])
    fields = dict(data)
    if (status in ACTIVE_MEMBER) != (old["status"] in ACTIVE_MEMBER):
        fields["access_revision"] = uuid4().hex
    if status == "archived" and old["status"] != "archived":
        fields["status_before_archive"] = old["status"]
    return {**old, **fields}


@router.patch("/members/{member_id}")
async def member_edit(member_id: str, payload: MemberPatch, actor: Current):
    actor.require("members")
    if actor.coach or actor.customer:
        deny()
    await actor.member(member_id)
    data = payload.model_dump(exclude_none=True)
    def update(old):
        if old["status"] == "archived":
            raise Conflict("Restore this member before editing")
        return member_update(old, data)

    row = await actor.store.change("members", actor.tenant_id, member_id, update)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "member.updated", member_id, fields=list(data))
    return actor.public_member(row)


@router.delete("/members/{member_id}", status_code=204)
async def archive_member(member_id: str, actor: Current):
    await member_edit(member_id, MemberPatch(status="archived"), actor)


@router.post("/members/{member_id}/restore")
async def restore_member(member_id: Identifier, actor: Current):
    actor.require("members")
    if actor.coach or actor.customer:
        deny()
    await actor.member(member_id, include_archived=True)
    await ensure_member_capacity(actor)

    def restore(old):
        if old["status"] != "archived":
            raise Conflict("Member is already in the directory")
        return member_update(old, {"status": old.get("status_before_archive", "inactive")})

    row = await actor.store.change("members", actor.tenant_id, member_id, restore)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "member.restored", member_id, status=row["status"])
    return actor.public_member(row)


class TrainerAssignment(Input):
    trainer_id: Identifier | None = None


@router.get("/members/{member_id}/trainers")
async def eligible_trainers(member_id: Identifier, actor: Current):
    actor.require("members")
    if actor.coach or actor.customer:
        deny()
    member = await actor.member(member_id)
    return [{"id": row["id"], "name": row["name"]} for row in await actor.store.find("users", actor.tenant_id)
            if row["role"] in {"trainer", "coach", "nutrition"}
            and (not row["branch_ids"] or member["branch_id"] in row["branch_ids"])]


@router.put("/members/{member_id}/trainer")
async def assign_trainer(member_id: Identifier, payload: TrainerAssignment, actor: Current):
    candidates = await eligible_trainers(member_id, actor)
    if payload.trainer_id and not any(row["id"] == payload.trainer_id for row in candidates):
        missing("Trainer is unavailable at this branch")

    def update(old):
        if old["status"] == "archived":
            raise Conflict("Restore this member before editing")
        return {**old, "trainer_id": payload.trainer_id}

    row = await actor.store.change("members", actor.tenant_id, member_id, update)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "member.trainer_updated", member_id,
                trainer_id=payload.trainer_id)
    return actor.public_member(row)


@router.get("/membership-plans")
async def gym_plans(actor: Current):
    actor.require("memberships")
    rows = await actor.store.find("membership_plans", actor.tenant_id)
    return [public_plan(row) for row in rows if not actor.customer or not row.get("retired")]


def public_plan(row):
    return {field: value for field, value in row.items() if field != "rate_history"}


def require_plan_pricing(actor):
    actor.require("memberships")
    if actor.customer or actor.coach or "finance" not in actor.permissions:
        deny()


@router.post("/membership-plans", status_code=201)
async def gym_plan_add(payload: GymPlan, actor: Current, request: Request):
    actor.require("memberships")
    if actor.customer:
        deny()
    return await create_membership_plan(actor, actor.tenant, payload, request)


async def create_membership_plan(actor, tenant, payload, request, *, plan_id=None, **audit_details):
    values = {**payload.model_dump(), "created_at": stamp()}
    if months := payload.duration_months:
        values["term"] = f"{months} month" + ("s" if months != 1 else "")
    plan = await actor.store.add("membership_plans", tenant["id"], values, plan_id)
    await invalidate_catalogue(request.app.state.redis, tenant)
    await audit(actor.store, tenant["id"], actor.user["id"], "membership_plan.created", plan["id"],
                price_minor=plan["price_minor"], **audit_details)
    return public_plan(plan)


@router.patch("/membership-plans/{plan_id}/presentation")
async def gym_plan_presentation(plan_id: Identifier, payload: PlanPresentation, actor: Current, request: Request):
    actor.require("memberships")
    if actor.customer or actor.coach:
        deny()
    changes = payload.model_dump()
    if "offer" not in payload.model_fields_set:
        changes.pop("offer")
    plan = await actor.store.change("membership_plans", actor.tenant_id, plan_id, lambda old: {**old, **changes})
    if not plan:
        missing("Membership plan is unavailable")
    await invalidate_catalogue(request.app.state.redis, actor.tenant)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "membership_plan.presentation_updated", plan_id)
    return public_plan(plan)


@router.patch("/membership-plans/{plan_id}")
async def gym_plan_update(plan_id: Identifier, payload: PlanUpdate, actor: Current, request: Request):
    require_plan_pricing(actor)
    return await update_membership_plan(actor, actor.tenant, plan_id, payload, request)


async def update_membership_plan(actor, tenant, plan_id, payload, request, **audit_details):
    changes = payload.model_dump(exclude={"version"})
    if "offer" not in payload.model_fields_set:
        changes.pop("offer")
    rate_fields = ("price_minor", "joining_fee_minor")

    def update(old):
        if old["version"] != payload.version:
            raise Conflict("This plan changed after you opened it. Close and reopen the editor to see the latest values.")
        before = {field: old.get(field, 0) for field in rate_fields}
        after = {field: changes[field] for field in rate_fields}
        history = old.get("rate_history", [])
        if before != after:
            history = [*history, {"before": before, "after": after, "changed_at": stamp()}][-25:]
        return {**old, **changes, "rate_history": history, "updated_at": stamp()}

    plan = await actor.store.change("membership_plans", tenant["id"], plan_id, update)
    if not plan:
        missing("Membership plan is unavailable")
    await invalidate_catalogue(request.app.state.redis, tenant)
    await audit(actor.store, tenant["id"], actor.user["id"], "membership_plan.updated", plan_id,
                price_minor=plan["price_minor"], joining_fee_minor=plan["joining_fee_minor"], retired=plan["retired"], **audit_details)
    return public_plan(plan)


@router.get("/membership-plans/{plan_id}/rate-history")
async def gym_plan_rate_history(plan_id: Identifier, actor: Current):
    require_plan_pricing(actor)
    plan = await actor.store.get("membership_plans", actor.tenant_id, plan_id)
    if not plan:
        missing("Membership plan is unavailable")
    return list(reversed(plan.get("rate_history", [])))


def membership_status(record, today):
    if record.get("cancelled_on"):
        return "cancelled"
    if date.fromisoformat(record["starts_on"]) > today:
        return "scheduled"
    if date.fromisoformat(record["ends_on"]) < today:
        return "expired"
    if any(date.fromisoformat(freeze["starts_on"]) <= today <= date.fromisoformat(freeze["ends_on"])
           for freeze in record["freezes"]):
        return "frozen"
    return "active"


def membership_records(state, today):
    return [{**item, "status": membership_status(item, today),
             "remaining_days": max(0, (date.fromisoformat(item["ends_on"]) -
                                       max(today, date.fromisoformat(item["starts_on"]))).days)}
            for item in (state or {}).get("records", [])]


@router.get("/memberships")
async def membership_list(actor: Current, member_id: Identifier | None = None, branch: Identifier | None = None):
    actor.require("memberships")
    if branch:
        await branch_exists(actor, branch)
    today = local_today(actor.tenant)
    if member_id or actor.customer:
        member = await actor.member(member_id)
        state = await actor.store.get("memberships", actor.tenant_id, member["id"])
        return membership_records(state, today)
    allowed_members = {row["id"] for row in await scoped_members(actor) if not branch or row["branch_id"] == branch}
    rows = await actor.store.find("memberships", actor.tenant_id)
    return [item for row in rows if row["id"] in allowed_members for item in membership_records(row, today)]


async def assign_membership(actor, member, plan, starts_on, record_id=None):
    key = member["id"]
    today = local_today(actor.tenant)
    record_id = record_id or uuid4().hex
    await actor.store.ensure("memberships", actor.tenant_id, key, {
        "member_id": key, "branch_id": member["branch_id"], "records": [], "created_at": stamp(),
    })

    def assign(row):
        items = row["records"]
        if any(item["id"] == record_id for item in items):
            return row
        current = [date.fromisoformat(item["ends_on"]) for item in items if not item.get("cancelled_on")]
        next_start = max(current, default=today - timedelta(days=1)) + timedelta(days=1)
        first = starts_on or max(today, next_start)
        if plan.get("duration_months"):
            year, month = divmod(first.year * 12 + first.month - 1 + plan["duration_months"], 12)
            anniversary = date(year, month + 1, min(first.day, monthrange(year, month + 1)[1]))
            last = anniversary - timedelta(days=1)
        else:
            last = first + timedelta(days=plan["duration_days"] - 1)
        if any(not item.get("cancelled_on") and first <= date.fromisoformat(item["ends_on"])
               and last >= date.fromisoformat(item["starts_on"]) for item in items):
            raise Conflict("This membership overlaps an existing membership")
        record = {
            "id": record_id, "tenant_id": actor.tenant_id, "member_id": key, "member_name": member["name"],
            "plan_id": plan["id"], "plan_name": plan["name"], "branch_id": member["branch_id"],
            "starts_on": first.isoformat(), "ends_on": last.isoformat(), "price_minor": plan["price_minor"],
            "joining_fee_minor": plan.get("joining_fee_minor", 0),
            "freezes": [], "created_at": stamp(),
        }
        return {**row, "records": [*items, record]}

    state = await actor.store.change("memberships", actor.tenant_id, key, assign)
    result = next(item for item in membership_records(state, today) if item["id"] == record_id)
    await actor.store.ensure("membership_events", actor.tenant_id, "assigned-" + record_id, {
        "member_id": key, "membership_id": record_id, "kind": "assigned", "created_at": stamp(),
    })
    return result


@router.post("/memberships", status_code=201)
async def membership_add(payload: MembershipInput, actor: Current):
    actor.require("memberships")
    if actor.customer:
        deny()
    member = await actor.member(payload.member_id)
    plan = await actor.store.get("membership_plans", actor.tenant_id, payload.plan_id)
    if not plan or plan.get("retired"):
        missing("Membership plan is unavailable")
    return await assign_membership(actor, member, plan, payload.starts_on)


@router.post("/memberships/{member_id}/{membership_id}/freeze")
async def membership_freeze(member_id: str, membership_id: str, payload: FreezeInput, actor: Current):
    actor.require("memberships")
    if actor.customer:
        deny()
    await actor.member(member_id)
    today = local_today(actor.tenant)
    until = today + timedelta(days=payload.days - 1)

    def freeze(row):
        item = next((item for item in row["records"] if item["id"] == membership_id), None)
        if not item:
            missing()
        if membership_status(item, today) != "active":
            raise Conflict("Only an active membership can be frozen")
        end = date.fromisoformat(item["ends_on"]) + timedelta(days=payload.days)
        if any(candidate["id"] != membership_id and not candidate.get("cancelled_on")
               and today < date.fromisoformat(candidate["starts_on"]) <= end for candidate in row["records"]):
            raise Conflict("The extension would overlap a scheduled renewal")
        updated = {**item, "ends_on": end.isoformat(),
                   "freezes": [*item["freezes"], {"starts_on": today.isoformat(), "ends_on": until.isoformat()}]}
        return {**row, "records": [updated if current["id"] == membership_id else current for current in row["records"]]}

    state = await actor.store.change("memberships", actor.tenant_id, member_id, freeze)
    if not state:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "membership.frozen", membership_id, days=payload.days)
    return next(item for item in membership_records(state, today) if item["id"] == membership_id)


async def sessions_for(actor, member_id=None, *, include_archived=False):
    if actor.customer or member_id:
        member = await actor.member(member_id, include_archived=include_archived)
        states = [await actor.store.get("attendance_sessions", actor.tenant_id, member["id"])]
    else:
        states = await actor.store.find("attendance_sessions", actor.tenant_id)
        if actor.coach:
            allowed = {m["id"] for m in await scoped_members(actor)}
            states = [state for state in states if state["id"] in allowed]
    return [session for state in states if state for session in state["sessions"] if actor.visible(session)]


def members_without_visits(members, sessions, tenant, branch=None):
    zone = ZoneInfo(tenant["timezone"])
    cutoff = local_today(tenant) - timedelta(days=13)
    recent = {row["member_id"] for row in sessions if (not branch or row["branch_id"] == branch)
              and parse_time(row["check_in"]).astimezone(zone).date() >= cutoff}
    return {member["id"] for member in members if member["status"] in ACTIVE_MEMBER
            and member["joined_on"] < cutoff.isoformat() and member["id"] not in recent}


async def matching_attendance(actor, member_id, branch, starts_on, ends_on, status, hour, weekday):
    actor.require("attendance")
    if branch:
        await branch_exists(actor, branch)
    zone = ZoneInfo(actor.tenant["timezone"])
    matches = []
    for row in await sessions_for(actor, member_id):
        when = parse_time(row["check_in"]).astimezone(zone)
        if ((not branch or row["branch_id"] == branch) and (not starts_on or when.date() >= starts_on)
                and (not ends_on or when.date() <= ends_on) and (not status or attendance_state(row) == status)
                and (hour is None or when.hour == hour) and (weekday is None or when.weekday() == weekday)):
            matches.append(row)
    return sorted(matches, key=lambda r: r["check_in"], reverse=True)


@router.get("/attendance")
async def attendance_list(actor: Current, member_id: Identifier | None = None,
                          limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
                          branch: Identifier | None = None, starts_on: date | None = None, ends_on: date | None = None,
                          status: str | None = None, hour: int | None = Query(None, ge=0, le=23),
                          weekday: int | None = Query(None, ge=0, le=6)):
    rows = await matching_attendance(actor, member_id, branch, starts_on, ends_on, status, hour, weekday)
    return rows[offset:offset + limit]


@router.get("/attendance/page")
async def attendance_page(actor: Current, member_id: Identifier | None = None,
                          limit: int = Query(10, ge=1, le=100), offset: int = Query(0, ge=0),
                          branch: Identifier | None = None, starts_on: date | None = None, ends_on: date | None = None,
                          status: str | None = None, hour: int | None = Query(None, ge=0, le=23),
                          weekday: int | None = Query(None, ge=0, le=6)):
    rows = await matching_attendance(actor, member_id, branch, starts_on, ends_on, status, hour, weekday)
    return {"items": rows[offset:offset + limit], "total": len(rows)}


@router.get("/attendance/export")
async def attendance_export(actor: Current, member_id: Identifier | None = None,
                            branch: Identifier | None = None, starts_on: date | None = None, ends_on: date | None = None,
                            status: str | None = None, hour: int | None = Query(None, ge=0, le=23),
                            weekday: int | None = Query(None, ge=0, le=6)):
    actor.require("exports")
    rows = await matching_attendance(actor, member_id, branch, starts_on, ends_on, status, hour, weekday)
    output = io.StringIO()
    fields = ("member_name", "branch_id", "check_in", "check_out", "duration_seconds", "source")
    writer = csv.writer(output)
    writer.writerow([*fields,"status"])
    for row in rows:
        writer.writerow([*(csv_cell(row.get(field)) for field in fields),attendance_state(row)])
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="attendance.csv"'})


@router.get("/attendance/branches/{branch_id}/qr")
async def branch_qr(branch_id: str, request: Request, actor: Current):
    actor.require("qr")
    if actor.customer:
        deny()
    await branch_exists(actor, branch_id)
    token = sign(request, {"tenant": actor.tenant_id, "branch": branch_id}, "formline-attendance", 90)
    payload = "formline://attendance?" + urlencode({"token": token})
    output = io.BytesIO()
    qrcode.make(payload).save(output, format="PNG")
    output.seek(0)
    return StreamingResponse(output, media_type="image/png", headers={"Cache-Control": "no-store"})


def attendance_state(session):
    if session["check_out"]:
        return "complete"
    return "incomplete" if parse_time(session["check_in"]) < now() - timedelta(hours=18) else "inside"


@router.post("/attendance/check-in", status_code=201)
async def check_in(payload: AttendanceInput, request: Request, actor: Current):
    actor.require("attendance")
    member = await actor.member(payload.member_id)
    if member["status"] not in ACTIVE_MEMBER:
        deny("Member account is inactive")
    branch = payload.branch_id or member["branch_id"]
    if payload.qr_token:
        actor.require("qr")
        try:
            claims = verify(request, payload.qr_token, "formline-attendance")
            if claims.get("tenant") != actor.tenant_id:
                raise jwt.InvalidTokenError()
            branch = claims["branch"]
        except (jwt.InvalidTokenError, KeyError):
            raise HTTPException(422, "The check-in QR has expired or is invalid")
    await branch_exists(actor, branch)
    today = local_today(actor.tenant)
    membership = await actor.store.get("memberships", actor.tenant_id, member["id"])
    if not any(item["status"] == "active" for item in membership_records(membership, today)):
        deny("An active membership is required for check-in")
    item = {"id": uuid4().hex, "tenant_id": actor.tenant_id, "member_id": member["id"],
            "member_name": member["name"], "branch_id": branch, "check_in": stamp(),
            "check_out": None, "duration_seconds": None, "source": "qr" if payload.qr_token else "manual"}
    await actor.store.ensure("attendance_sessions", actor.tenant_id, member["id"], {
        "member_id": member["id"], "branch_id": branch, "sessions": [], "created_at": stamp(),
    })

    def open_session(row):
        if any(attendance_state(session) == "inside" for session in row["sessions"]):
            raise Conflict("Member already has an open session")
        return {**row, "sessions": [*row["sessions"], item]}

    await actor.store.change("attendance_sessions", actor.tenant_id, member["id"], open_session)
    return item


async def close_session(actor, member, ended_at, correction=None, session_id=None):
    def close(row):
        rows = row["sessions"]
        session = next((item for item in reversed(rows) if
                        item["id"] == session_id), None) if session_id else next(
            (item for item in reversed(rows) if attendance_state(item) == "inside"), None)
        if not session:
            raise Conflict("No matching open session")
        actor.branch(session["branch_id"])
        seconds = attendance_seconds(session["check_in"], ended_at)
        if parse_time(ended_at) > now() + timedelta(seconds=3):
            raise HTTPException(422, "Check-out cannot be in the future")
        for other in rows:
            if other["id"] != session["id"] and session["check_in"] < other["check_in"] < ended_at:
                raise Conflict("The correction overlaps another check-in")
        update = {**session, "check_out": ended_at, "duration_seconds": seconds}
        if correction:
            update["correction"] = correction
        return {**row, "sessions": [update if item["id"] == session["id"] else item for item in rows]}

    state = await actor.store.change("attendance_sessions", actor.tenant_id, member["id"], close)
    if not state:
        raise Conflict("No matching open session")
    return next(item for item in reversed(state["sessions"]) if
                (session_id and item["id"] == session_id) or (not session_id and item["check_out"] == ended_at))


@router.post("/attendance/check-out")
async def check_out(payload: AttendanceInput, request: Request, actor: Current):
    actor.require("attendance")
    member = await actor.member(payload.member_id)
    if payload.qr_token:
        actor.require("qr")
        try:
            claims = verify(request, payload.qr_token, "formline-attendance")
            if claims.get("tenant") != actor.tenant_id:
                raise jwt.InvalidTokenError()
            open_sessions = [row for row in await sessions_for(actor, member["id"]) if attendance_state(row) == "inside"]
            if not open_sessions or claims.get("branch") != open_sessions[-1]["branch_id"]:
                raise jwt.InvalidTokenError()
        except jwt.InvalidTokenError:
            raise HTTPException(422, "The check-out QR is invalid for this session")
    return await close_session(actor, member, stamp())


@router.patch("/attendance/{member_id}/{session_id}")
async def correct_attendance(member_id: str, session_id: str, payload: CorrectionInput, actor: Current):
    actor.require("attendance")
    if actor.customer or actor.coach:
        deny()
    member = await actor.member(member_id, include_archived=True)
    prior = next((row for row in await sessions_for(actor, member_id, include_archived=True) if row["id"] == session_id), None)
    if not prior:
        missing()
    updated = await close_session(actor, member, payload.check_out.astimezone(now().tzinfo).isoformat(),
                                  payload.reason, session_id)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "attendance.corrected", session_id,
                previous=prior["check_out"], updated=updated["check_out"], reason=payload.reason)
    return updated


@router.get("/progress")
async def progress(actor: Current, member_id: Identifier | None = None):
    actor.require("progress")
    member = await actor.member(member_id, consent=True)
    rows = await actor.store.find("body_measurements", actor.tenant_id, member_id=member["id"])
    return {"baseline_kg": member.get("baseline_kg"), "joined_on": member["joined_on"],
            "measurements": sorted(rows, key=lambda row: row["measured_at"], reverse=True)}


@router.post("/progress", status_code=201)
async def progress_add(payload: MeasurementInput, actor: Current):
    actor.require("progress")
    member = await actor.member(payload.member_id, consent=True)
    if payload.metric == "body_fat" and payload.value > 100:
        raise HTTPException(422, "Body fat percentage cannot exceed 100")
    return await actor.store.add("body_measurements", actor.tenant_id, {
        **payload.model_dump(), "member_id": member["id"], "unit": UNITS[payload.metric],
        "branch_id": member["branch_id"], "measured_at": stamp(), "created_at": stamp(),
        "entered_by": actor.user["id"],
    })


@router.get("/workouts")
async def workouts(actor: Current, member_id: Identifier | None = None):
    actor.require("workouts")
    member = await actor.member(member_id)
    logged = await actor.store.find("workout_sessions", actor.tenant_id, member_id=member["id"])
    plans = await actor.store.find("workout_plans", actor.tenant_id, member_id=member["id"])
    return {"sessions": sorted(logged, key=lambda row: row["created_at"], reverse=True), "plans": plans}


@router.post("/workouts", status_code=201)
async def log_workout(payload: WorkoutInput, actor: Current):
    actor.require("workouts")
    member = await actor.member(payload.member_id)
    return await actor.store.add("workout_sessions", actor.tenant_id, {
        **payload.model_dump(), "member_id": member["id"], "branch_id": member["branch_id"], "created_at": stamp(),
    })


@router.post("/workouts/plans", status_code=201)
async def assign_workout(payload: WorkoutInput, actor: Current):
    actor.require("workouts")
    if actor.customer:
        deny()
    member = await actor.member(payload.member_id)
    return await actor.store.add("workout_plans", actor.tenant_id, {
        **payload.model_dump(), "member_id": member["id"], "branch_id": member["branch_id"], "created_at": stamp(),
    })


def class_result(row, actor):
    spots = len(row["booked"])
    result = {k: v for k, v in row.items() if k not in {"booked", "invited", "creation_input"}}
    return {**result, "booked_count": spots, "is_booked": actor.user.get("member_id") in row["booked"]}


def can_see_class(row, actor):
    return actor.visible(row) and (not actor.customer or not row.get("private")
                                   or actor.user["member_id"] in row.get("invited", []))


@router.get("/classes")
async def classes(actor: Current):
    actor.require("classes")
    return [class_result(row, actor) for row in sorted(await actor.store.find("classes", actor.tenant_id),
            key=lambda row: row["starts_at"]) if can_see_class(row, actor)]


@router.get("/classes/assignable-members")
async def class_candidates(actor: Current, branch: Identifier, q: str = Query("", max_length=100),
                           offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=100)):
    actor.require("classes")
    if actor.customer:
        deny()
    return await assignment_candidates(actor, q, branch, offset, limit)


@router.get("/classes/{key}/roster")
async def class_roster(key: Identifier, actor: Current):
    actor.require("classes")
    if actor.customer:
        deny()
    row = await actor.store.get("classes", actor.tenant_id, key)
    if not row or not actor.visible(row):
        missing()
    booked, invited = set(row["booked"]), set(row.get("invited", []))
    members = [member for member in await scoped_members(actor) if member["id"] in booked | invited]
    return [{"id": member["id"], "name": member["name"], "invited": member["id"] in invited,
             "booked": member["id"] in booked} for member in sorted(members, key=lambda member: member["name"].casefold())]


@router.post("/classes", status_code=201)
async def class_add(payload: ClassInput, actor: Current):
    actor.require("classes")
    if actor.customer:
        deny()
    await branch_exists(actor, payload.branch_id)
    selected = list(dict.fromkeys(payload.member_ids))
    if len(selected) > payload.capacity:
        raise HTTPException(422, "Capacity must cover every selected member")
    if payload.private and not selected:
        raise HTTPException(422, "Select at least one member for a private class")
    data = {**payload.model_dump(mode="json", exclude={"member_ids", "request_id"}),
            "starts_at": payload.starts_at.astimezone(now().tzinfo).isoformat()}
    identity = uuid5(NAMESPACE_URL, f'class/{actor.tenant_id}/{actor.user["id"]}/{payload.request_id}').hex if payload.request_id else None
    inputs = {**data, "invited": selected}
    row = await actor.store.get("classes", actor.tenant_id, identity) if identity else None
    if not row:
        if payload.starts_at <= now():
            raise HTTPException(422, "Schedule a future class")
        for member_id in selected:
            member = await actor.member(member_id)
            if member["branch_id"] != payload.branch_id or member["status"] not in ACTIVE_MEMBER:
                raise HTTPException(422, "Choose active or trial members from this branch")
        values = {**inputs, "booked": selected, "created_at": stamp(), "creation_input": inputs}
        row = (await actor.store.ensure("classes", actor.tenant_id, identity, values) if identity else
               await actor.store.add("classes", actor.tenant_id, values))
    if row.get("creation_input") != inputs:
        raise Conflict("This class was already created with different details")
    recipients = [member_id for member_id in selected if member_id in row["booked"]]
    notified = await class_notices(actor, row, recipients, "assigned") if not row.get("cancelled_at") else 0
    return {**class_result(row, actor), "notified_members": notified}


async def change_class(actor, key, payload, *, cancel=False):
    actor.require("classes")
    if actor.customer:
        deny()
    changes = payload.model_dump(mode="json", exclude={"version"}, exclude_unset=True)
    if not cancel:
        if payload.starts_at <= now():
            raise HTTPException(422, "Schedule a future class")
        changes["starts_at"] = payload.starts_at.astimezone(now().tzinfo).isoformat()

    def apply(row):
        actor.branch(row["branch_id"])
        if row["version"] != payload.version:
            raise Conflict("The class or its bookings changed. Refresh the schedule and try again.")
        if row.get("cancelled_at") or parse_time(row["starts_at"]) <= now():
            raise Conflict("Only upcoming scheduled classes can be changed")
        if cancel:
            return {**row, "cancelled_at": stamp(), "cancellation_reason": payload.reason}
        if payload.capacity < len(row["booked"]):
            raise Conflict("Capacity cannot be less than the number of bookings")
        return {**row, **changes}

    row = await actor.store.change("classes", actor.tenant_id, key, apply)
    if not row:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "class.cancelled" if cancel else "class.updated",
                key, changes=changes)
    await class_notices(actor, row, row["booked"], "cancelled" if cancel else "updated")
    return class_result(row, actor)


@router.patch("/classes/{key}")
async def class_edit(key: Identifier, payload: ClassUpdate, actor: Current):
    return await change_class(actor, key, payload)


@router.post("/classes/{key}/cancel")
async def class_cancel(key: Identifier, payload: ClassCancellation, actor: Current):
    return await change_class(actor, key, payload, cancel=True)


async def set_booking(key, actor, cancel):
    actor.require("classes")
    if not actor.customer:
        deny("Use a member account to book a class")
    member = await actor.member()
    if member["status"] not in ACTIVE_MEMBER:
        deny("Member account is inactive")

    def book(row):
        if not can_see_class(row, actor):
            missing()
        if row.get("cancelled_at") or parse_time(row["starts_at"]) <= now():
            raise Conflict("Bookings are closed")
        booked = row["booked"]
        if cancel:
            return {**row, "booked": [item for item in booked if item != member["id"]]}
        if member["id"] in booked:
            return row
        if len(booked) >= row["capacity"]:
            raise Conflict("This class is sold out")
        return {**row, "booked": [*booked, member["id"]]}

    row = await actor.store.change("classes", actor.tenant_id, key, book)
    if not row:
        missing()
    if not cancel and member["id"] not in row.get("invited", []):
        await class_notices(actor, row, [member["id"]], "booked")
    return class_result(row, actor)


@router.post("/classes/{key}/booking")
async def book_class(key: str, actor: Current):
    return await set_booking(key, actor, False)


@router.delete("/classes/{key}/booking")
async def cancel_class(key: str, actor: Current):
    return await set_booking(key, actor, True)

