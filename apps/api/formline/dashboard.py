import asyncio
import json
from collections import Counter
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse

from .auth import Current
from .domain import Identifier, local_today, now, parse_time
from .operations import attendance_state, branch_exists, members_without_visits, membership_records, scoped_members, sessions_for
from .workout_library import member_programs

router = APIRouter(tags=["Dashboards"])


def allowed(actor, feature):
    return feature in actor.permissions and feature in actor.features


@router.get("/dashboard")
async def dashboard(actor: Current, days: int = Query(7, ge=2, le=90), branch: Identifier | None = None):
    actor.require("dashboard")
    if not actor.tenant:
        return {"scope": "platform"}
    if branch:
        await branch_exists(actor, branch)
    zone = ZoneInfo(actor.tenant["timezone"])
    today = local_today(actor.tenant)

    def day(timestamp):
        return parse_time(timestamp).astimezone(zone).date()

    def restrict(row):
        return actor.visible(row) and (not branch or row.get("branch_id") == branch)

    if actor.customer:
        member = await actor.member()
        records = await actor.store.get("memberships", actor.tenant_id, member["id"]) if allowed(actor, "memberships") else None
        sessions = await sessions_for(actor) if allowed(actor, "attendance") else []
        progress = await actor.store.find("body_measurements", actor.tenant_id, member_id=member["id"]) if allowed(actor, "progress") else []
        plans = await actor.store.find("workout_plans", actor.tenant_id, member_id=member["id"]) if allowed(actor, "workouts") else []
        logs = await actor.store.find("workout_sessions", actor.tenant_id, member_id=member["id"]) if allowed(actor, "workouts") else []
        programs = await member_programs(actor, member["id"]) if allowed(actor, "workouts") else []
        classes = await actor.store.find("classes", actor.tenant_id) if allowed(actor, "classes") else []
        instant = now()
        weights = sorted([row for row in progress if row["metric"] == "weight"], key=lambda row: row["measured_at"])
        visits = {day(row["check_in"]) for row in sessions}
        streak = 0
        current = today if today in visits else today - timedelta(days=1)
        while current in visits:
            current -= timedelta(days=1)
            streak += 1
        durations = [row["duration_seconds"] for row in sessions if row["duration_seconds"] is not None]
        memberships = membership_records(records, today)
        membership = next((r for r in memberships if r["status"] in {"active", "frozen"}), None)
        if not membership:
            membership = min((r for r in memberships if r["status"] == "scheduled"),
                             key=lambda row: row["starts_on"], default=None)
        return {"scope": "member", "member": actor.public_member(member), "membership": membership,
                "days_since_joining": max(0, (today - date.fromisoformat(member["joined_on"])).days),
                "live_session": next((r for r in reversed(sessions) if attendance_state(r) == "inside"), None),
                "total_seconds": sum(durations), "average_seconds": sum(durations) // len(durations) if durations else 0,
                "visits": len(sessions), "streak": streak, "workout_count": len(logs), "workout_plans": plans,
                "workout_programs": programs, "workouts_week": sum(day(row["created_at"]) >= today - timedelta(days=6) for row in logs),
                "upcoming_class_bookings": sum(not row.get("cancelled_at") and member["id"] in row["booked"] and restrict(row)
                                               and parse_time(row["starts_at"]) > instant
                                               for row in classes),
                "weights": weights, "recent_sessions": sorted(sessions, key=lambda row: row["check_in"], reverse=True)[:5]}

    members = [row for row in await scoped_members(actor) if restrict(row)] if allowed(actor, "members") else []
    member_ids = {row["id"] for row in members}
    sessions = [row for row in await sessions_for(actor) if restrict(row)] if allowed(actor, "attendance") else []
    ledger = [row for row in await actor.store.find("payments", actor.tenant_id) if restrict(row)] if allowed(actor, "finance") else []
    costs = [row for row in await actor.store.find("expenses", actor.tenant_id) if restrict(row)] if allowed(actor, "finance") else []
    membership = await actor.store.find("memberships", actor.tenant_id) if allowed(actor, "memberships") else []
    terms = [item for row in membership if row["id"] in member_ids for item in membership_records(row, today)]
    instant = now()
    classes = [row for row in await actor.store.find("classes", actor.tenant_id) if not row.get("cancelled_at") and restrict(row)
               and parse_time(row["starts_at"]) > instant] if allowed(actor, "classes") else []
    counts = Counter(day(row["check_in"]) for row in sessions)
    window_start = today - timedelta(days=days - 1)
    previous = sum(count for when, count in counts.items() if window_start - timedelta(days=days) <= when < window_start)
    revenue = Counter()
    for payment in ledger:
        revenue[day(payment["created_at"])] += payment["amount_minor"]
    month = today.strftime("%Y-%m")
    durations = [row["duration_seconds"] for row in sessions if row["duration_seconds"] is not None]
    trend = [{"date": current.isoformat(), "attendance": counts[current], "collected_minor": revenue[current]}
             for current in (today - timedelta(days=offset) for offset in reversed(range(days)))]
    recent = sorted(sessions, key=lambda row: row["check_in"], reverse=True)[:6]
    upcoming = sorted([term for term in terms if term["status"] == "active" and term["remaining_days"] <= 30],
                      key=lambda item: item["ends_on"])
    return {
        "scope": "gym", "date": today, "members": len(members),
        "active_members": sum(row["status"] == "active" for row in members),
        "paused_members": sum(row["status"] in {"inactive", "suspended"} for row in members),
        "members_without_visits": len(members_without_visits(members, sessions, actor.tenant, branch)) if allowed(actor, "attendance") else 0,
        "previous_visits": previous,
        "new_members_month": sum(row["joined_on"].startswith(month) and row["joined_on"] <= today.isoformat() for row in members),
        "new_members_today": sum(row["joined_on"] == today.isoformat() for row in members),
        "checkins_today": counts[today], "checkouts_today": sum(bool(r["check_out"]) and day(r["check_out"]) == today for r in sessions),
        "inside": sum(attendance_state(row) == "inside" for row in sessions),
        "average_seconds": sum(durations) // len(durations) if durations else 0,
        "collected_month_minor": sum(amount for when, amount in revenue.items() if when <= today and when.isoformat().startswith(month)),
        "costs_month_minor": sum(row["amount_minor"] for row in costs if row["incurred_on"].startswith(month)
                                 and row["incurred_on"] <= today.isoformat()),
        "collected_today_minor": revenue[today], "expiring": upcoming,
        "expiry_counts": {n: sum(row["remaining_days"] <= n for row in upcoming) for n in (0, 3, 7, 15, 30)},
        "trend": trend, "recent_sessions": recent,
        "upcoming_classes": [{**{k: row[k] for k in ("id", "title", "starts_at", "instructor", "capacity")},
                              "booked_count": len(row["booked"])}
                             for row in sorted(classes, key=lambda r: r["starts_at"])[:5]],
    }


@router.get("/attendance/occupancy/events")
async def occupancy(request: Request, actor: Current):
    actor.require("attendance")
    if actor.customer:
        from .domain import deny
        deny()

    async def events():
        for _ in range(12):
            if await request.is_disconnected():
                return
            sessions = await sessions_for(actor)
            count = sum(attendance_state(row) == "inside" for row in sessions)
            yield "data: " + json.dumps({"inside": count}) + "\n\n"
            await asyncio.sleep(5)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})

