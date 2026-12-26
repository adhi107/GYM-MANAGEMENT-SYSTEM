from datetime import timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query

from .auth import Current
from .domain import Identifier, Input, audit, deny, local_today, parse_time, stamp
from .finance import payment_rows
from .operations import membership_records, sessions_for

router = APIRouter(prefix="/profile", tags=["Member privacy"])


class Consent(Input):
    progress_consent: bool


@router.get("/members/{member_id}")
async def member_profile(
    member_id: Identifier, actor: Current,
    days: int = Query(30, ge=0, le=365), offset: int = Query(0, ge=0),
    limit: int = Query(15, ge=1, le=100),
):
    actor.require("members")
    member = await actor.member(member_id, include_archived=True)
    today = local_today(actor.tenant)
    permitted = actor.features & actor.permissions
    branch = await actor.store.get("branches", actor.tenant_id, member["branch_id"])
    trainer = (await actor.store.get("users", actor.tenant_id, member["trainer_id"])
               if member.get("trainer_id") else None)
    result = {
        "member": actor.public_member(member),
        "branch_name": branch["name"] if branch else None,
        "trainer_name": trainer["name"] if trainer else None,
    }
    if "memberships" in permitted:
        state = await actor.store.get("memberships", actor.tenant_id, member_id)
        result["memberships"] = sorted(membership_records(state, today),
                                       key=lambda row: row["starts_on"], reverse=True)
    if "attendance" in permitted:
        timezone = ZoneInfo(actor.tenant["timezone"])
        cutoff = today - timedelta(days=days - 1) if days else None
        rows = sorted(await sessions_for(actor, member_id, include_archived=True), key=lambda row: row["check_in"], reverse=True)
        visits = [(row, parse_time(row["check_in"]).astimezone(timezone).date()) for row in rows]
        filtered = [(row, day) for row, day in visits if cutoff is None or day >= cutoff]
        result["attendance"] = {
            "items": [row for row, _ in filtered[offset:offset + limit]],
            "total": len(filtered), "days_visited": len({day for _, day in filtered}),
            "confirmed_seconds": sum(row["duration_seconds"] or 0 for row, _ in filtered),
            "last_visit": rows[0]["check_in"] if rows else None,
        }
    if "finance" in permitted:
        ledger = await payment_rows(actor, member_id, include_archived=True)
        totals: dict[str, int] = {}
        for row in ledger:
            currency = row["currency"]
            totals[currency] = totals.get(currency, 0) + row["amount_minor"]
        result["fees"] = {"payments": ledger, "totals": totals}
    return result


@router.put("/consent")
async def consent(payload: Consent, actor: Current):
    actor.require("dashboard")
    if not actor.customer:
        deny()
    member = await actor.member()
    await actor.store.change("members",actor.tenant_id,member["id"],
                             lambda row: {**row,"progress_consent":payload.progress_consent})
    await actor.store.add("consent_records",actor.tenant_id,{
        "member_id":member["id"],"type":"progress","value":payload.progress_consent,
        "user_id":actor.user["id"],"created_at":stamp(),
    })
    await audit(actor.store,actor.tenant_id,actor.user["id"],"consent.updated",member["id"],
                progress=payload.progress_consent)
    return {"progress_consent":payload.progress_consent}


@router.get("/data")
async def export_personal_data(actor: Current):
    actor.require("dashboard")
    if not actor.customer:
        deny()
    member = await actor.member()
    result = {"member":actor.public_member(member)}
    for name in ("body_measurements","workout_sessions","workout_plans","workout_programs","workout_checklists","nutrition_assignments","nutrition_logs",
                 "wellness_logs","payments","consent_records"):
        result[name] = await actor.store.find(name,actor.tenant_id,member_id=member["id"])
    for name in ("memberships","attendance_sessions"):
        result[name] = await actor.store.get(name,actor.tenant_id,member["id"])
    await audit(actor.store,actor.tenant_id,actor.user["id"],"member.personal_export",member["id"])
    return result


@router.post("/deletion-request", status_code=202)
async def deletion_request(actor: Current):
    actor.require("dashboard")
    if not actor.customer:
        deny()
    member = await actor.member()
    request = await actor.store.ensure("background_jobs",actor.tenant_id,"privacy-delete-"+member["id"],{
        "kind":"privacy_deletion_request","status":"awaiting_review","member_id":member["id"],
        "branch_id":member["branch_id"],"created_at":stamp(),
    })
    return {"id":request["id"],"status":request["status"]}

