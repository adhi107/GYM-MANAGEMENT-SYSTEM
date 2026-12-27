from collections import Counter
from datetime import date, timedelta
from typing import Literal
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, model_validator

from .auth import Current
from .domain import ACTIVE_MEMBER, Identifier, Input, Label, WorkoutInput, audit, deny, local_today, missing, parse_time, stamp
from .in_app import member_accounts, notify
from .operations import assignment_candidates
from .store import Conflict

router = APIRouter(prefix="/workouts", tags=["Workout library"])
WorkoutCadence = Literal["daily", "weekly", "two_week", "four_week"]
CYCLE_DAYS = {"daily": 1, "weekly": 7, "two_week": 14, "four_week": 28}


class Exercise(WorkoutInput):
    member_id: None = Field(default=None, exclude=True)
    day: int = Field(default=1, ge=1, le=max(CYCLE_DAYS.values()))


class Template(Input):
    title: Label
    focus: Label
    level: Label
    notes: str = Field(default="", max_length=400)
    cadence: WorkoutCadence = "daily"
    exercises: list[Exercise] = Field(min_length=1, max_length=112)

    @model_validator(mode="after")
    def validate_days(self):
        days = Counter(exercise.day for exercise in self.exercises)
        if max(days) > CYCLE_DAYS[self.cadence]:
            raise ValueError("Choose training days within the selected rotation.")
        if max(days.values()) > 20:
            raise ValueError("Schedule up to 20 exercises per training day.")
        return self


class TemplateEdit(Template):
    version: int = Field(ge=0)


class ProgramEdit(Template):
    version: int = Field(ge=1)
    ends_on: date | None = None


class Assignment(Input):
    member_ids: list[Identifier] = Field(min_length=1, max_length=50)
    starts_on: date | None = None
    ends_on: date | None = None


class Completion(Input):
    assignment_id: Identifier
    idempotency_key: Identifier | None = None
    minutes: int = Field(ge=1, le=600)
    notes: str = Field(default="", max_length=400)
    workout_on: date | None = None


class ExerciseCheck(Input):
    completed: bool


class PlanEdit(WorkoutInput):
    version: int = Field(ge=1)


def exercise(title, sets, reps, minutes=0, notes=""):
    return Exercise(title=title, sets=sets, reps=reps, minutes=minutes, notes=notes).model_dump()


def training_days(sessions):
    return [{**movement, "day": day} for day, movements in sessions.items() for movement in movements]


STARTERS = {
    "starter-daily-movement": {
        "title": "Daily movement break", "focus": "Mobility", "level": "Beginner", "cadence": "daily",
        "notes": "Keep the walk easy and move through a comfortable range.",
        "exercises": [exercise("Walking", 1, 1, 10), exercise("Cat-cow", 1, 8),
                      exercise("Wall shoulder slide", 1, 8)],
    },
    "starter-full-body": {
        "title": "Full Body Foundations", "focus": "Strength", "level": "Beginner",
        "notes": "Start with a light warm-up. Rest 60–90 seconds between strength sets.",
        "exercises": [
            exercise("Goblet squat", 3, 10), exercise("Dumbbell row", 3, 10, notes="Repetitions per side"),
            exercise("Incline push-up", 3, 10), exercise("Dumbbell Romanian deadlift", 3, 10),
        ],
    },
    "starter-upper": {
        "title": "Upper Body Strength", "focus": "Strength", "level": "Intermediate",
        "notes": "Warm up each movement before your working sets.",
        "exercises": [
            exercise("Dumbbell bench press", 4, 8), exercise("Lat pulldown", 3, 10),
            exercise("Seated cable row", 3, 10), exercise("Dumbbell shoulder press", 3, 8),
        ],
    },
    "starter-lower": {
        "title": "Lower Body Strength", "focus": "Strength", "level": "Intermediate",
        "notes": "Rest 90–120 seconds between working sets.",
        "exercises": [
            exercise("Leg press", 3, 10), exercise("Dumbbell Romanian deadlift", 3, 10),
            exercise("Reverse lunge", 3, 8, notes="Repetitions per side"), exercise("Standing calf raise", 3, 12),
        ],
    },
    "starter-conditioning": {
        "title": "Low-Impact Conditioning", "focus": "Conditioning", "level": "Beginner",
        "notes": "Use a pace you can maintain while speaking in short sentences.",
        "exercises": [
            exercise("Stationary bike", 1, 1, 8, "Easy warm-up"),
            exercise("Treadmill walk", 1, 1, 15), exercise("Stationary bike", 1, 1, 5, "Easy cool-down"),
        ],
    },
    "starter-mobility": {
        "title": "Mobility Reset", "focus": "Mobility", "level": "All levels",
        "notes": "Move slowly through a comfortable range.",
        "exercises": [
            exercise("Cat-cow", 2, 8), exercise("Thoracic rotation", 2, 8, notes="Repetitions per side"),
            exercise("90/90 hip switches", 2, 8), exercise("Ankle rocks", 2, 10, notes="Repetitions per side"),
        ],
    },
    "starter-beginner-week": {
        "title": "A week of training foundations", "focus": "Strength", "level": "Beginner", "cadence": "weekly",
        "notes": "Follow the scheduled sessions and use the open days to recover or take a comfortable walk.",
        "exercises": [
            {**exercise("Goblet squat", 3, 10), "day": 1}, {**exercise("Incline push-up", 3, 10), "day": 1},
            {**exercise("Stationary bike", 1, 1, 15), "day": 3}, {**exercise("Thoracic rotation", 2, 8), "day": 3},
            {**exercise("Dumbbell row", 3, 10), "day": 5}, {**exercise("Reverse lunge", 3, 8), "day": 5},
        ],
    },
    "starter-three-session-week": {
        "title": "Three-session strength week", "focus": "Strength", "level": "Beginner", "cadence": "weekly",
        "notes": "Alternate the upper-body, lower-body, and full-body sessions with rest days.",
        "exercises": training_days({
            1: [exercise("Dumbbell bench press", 2, 10), exercise("Seated cable row", 2, 10)],
            3: [exercise("Leg press", 2, 10), exercise("Glute bridge", 2, 12)],
            5: [exercise("Goblet squat", 2, 8), exercise("Lat pulldown", 2, 10), exercise("Plank", 2, 1, notes="Hold each set for 20 seconds")],
        }),
    },
    "starter-two-week-balance": {
        "title": "Two-week strength and mobility", "focus": "Strength and mobility", "level": "Beginner", "cadence": "two_week",
        "notes": "Use a manageable load and focus on control. Open days are rest days.",
        "exercises": training_days({
            1: [exercise("Goblet squat", 2, 10), exercise("Incline push-up", 2, 8)],
            3: [exercise("Stationary bike", 1, 1, 12), exercise("Thoracic rotation", 2, 6)],
            5: [exercise("Dumbbell row", 2, 10), exercise("Glute bridge", 2, 12)],
            8: [exercise("Bodyweight squat", 2, 12), exercise("Chest press machine", 2, 10)],
            10: [exercise("Treadmill walking", 1, 1, 15), exercise("Ankle rocks", 2, 8)],
            12: [exercise("Lat pulldown", 2, 10), exercise("Step-up", 2, 8)],
        }),
    },
    "starter-four-week-conditioning": {
        "title": "Four-week conditioning rotation", "focus": "Conditioning", "level": "Beginner", "cadence": "four_week",
        "notes": "Use a pace you can maintain while talking. Repeat the comfortable duration from an earlier week when needed.",
        "exercises": training_days({
            week * 7 + day: movements
            for week, minutes in enumerate((12, 14, 16, 12))
            for day, movements in {
                1: [exercise("Stationary bike", 1, 1, minutes), exercise("Cat-cow", 1, 8)],
                3: [exercise("Chair squat", 2, 10), exercise("Seated cable row", 2, 10)],
                5: [exercise("Treadmill walking", 1, 1, minutes), exercise("Thoracic rotation", 1, 8)],
            }.items()
        }),
    },
}


def staff(actor):
    actor.require("workouts")
    if actor.customer:
        deny()


async def template_for(actor, key):
    row = await actor.store.get("workout_templates", actor.tenant_id, key)
    if not row and key in STARTERS:
        return {**STARTERS[key], "id": key, "built_in": True, "version": 0}
    if not row:
        missing("Workout template is unavailable")
    return row


@router.get("/templates")
async def templates(actor: Current):
    staff(actor)
    stored = {row["id"]: row for row in await actor.store.find("workout_templates", actor.tenant_id)}
    custom = [row for key, row in stored.items() if key not in STARTERS]
    return [*sorted(custom, key=lambda row: row["title"].casefold()),
            *[stored.get(key, {**template, "id": key, "built_in": True, "version": 0}) for key, template in STARTERS.items()]]


@router.post("/templates", status_code=201)
async def create_template(payload: Template, actor: Current):
    staff(actor)
    return await actor.store.add("workout_templates", actor.tenant_id, {
        **payload.model_dump(), "created_by": actor.user["id"], "created_at": stamp(),
    })


@router.put("/templates/{key}")
async def edit_template(key: Identifier, payload: TemplateEdit, actor: Current):
    staff(actor)
    values = payload.model_dump(exclude={"version"})
    if key in STARTERS and payload.version == 0:
        try:
            return await actor.store.add("workout_templates", actor.tenant_id, {
                **values, "created_by": actor.user["id"], "created_at": stamp(), "built_in": True,
            }, key)
        except Conflict:
            raise Conflict("Template changed. Refresh it before editing.") from None

    def edit(old):
        if actor.coach and not old.get("built_in") and old["created_by"] != actor.user["id"]:
            deny()
        if old["version"] != payload.version:
            raise Conflict("Template changed. Refresh it before editing.")
        return {**old, **values, "updated_at": stamp()}

    row = await actor.store.change("workout_templates", actor.tenant_id, key, edit)
    if not row:
        missing("Workout template is unavailable")
    return row


@router.get("/assignable-members")
async def assignable_members(actor: Current, q: str = Query("", max_length=100), branch: Identifier | None = None,
                             offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=200)):
    staff(actor)
    return await assignment_candidates(actor, q, branch, offset, limit)


@router.post("/templates/{key}/assign")
async def assign_template(key: Identifier, payload: Assignment, actor: Current):
    staff(actor)
    template = await template_for(actor, key)
    members = [await actor.member(member_id) for member_id in dict.fromkeys(payload.member_ids)]
    if any(row["status"] not in ACTIVE_MEMBER for row in members):
        raise HTTPException(422, "Choose active or trial members")
    today = local_today(actor.tenant)
    starts_on = payload.starts_on or today
    if starts_on < today or (payload.ends_on and payload.ends_on < starts_on):
        raise HTTPException(422, "Choose a start date from today and an end date on or after it")
    assigned = []
    for member in members:
        identity = uuid5(NAMESPACE_URL, f'{actor.tenant_id}/{member["id"]}/{key}').hex
        snapshot = {field: template[field] for field in ("title", "focus", "level", "notes", "exercises")}
        data = {**snapshot, "member_id": member["id"], "branch_id": member["branch_id"], "template_id": key,
                "assigned_by": actor.user["id"], "assigned_at": stamp(), "status": "active",
                "cadence": template.get("cadence", "daily"), "starts_on": starts_on.isoformat(),
                "ends_on": payload.ends_on.isoformat() if payload.ends_on else None, "revisions": []}
        try:
            row = await actor.store.add("workout_programs", actor.tenant_id, {**data, "created_at": stamp()}, identity)
        except Conflict:
            row = await actor.store.get("workout_programs", actor.tenant_id, identity)
            if row["status"] != "active" or row.get("ends_on") and row["ends_on"] < today.isoformat():
                row = await actor.store.change("workout_programs", actor.tenant_id, identity,
                                               lambda old: old if old["status"] == "active" and
                                               (not old.get("ends_on") or old["ends_on"] >= today.isoformat()) else {**old, **data})
        assigned.append(row)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "workout.assigned", key,
                member_ids=[row["member_id"] for row in assigned])
    if "notifications" in actor.features:
        programs_by_member = {row["member_id"]: row for row in assigned}
        for account in await member_accounts(actor.store, actor.tenant_id, programs_by_member):
            row = programs_by_member[account["member_id"]]
            starts = row.get("starts_on") or today.isoformat()
            await notify(actor.store, actor.tenant_id, account["id"], f'workout/{row["id"]}/{row["assigned_at"]}',
                         subject="New workout plan", body=f'{row["title"]} starts on {starts}.', link="workouts")
    return {"assigned": assigned}


async def member_programs(actor, member_id):
    rows = await actor.store.find("workout_programs", actor.tenant_id, member_id=member_id)
    today = local_today(actor.tenant)
    active = [row for row in rows if row["status"] == "active" and (not row.get("ends_on") or row["ends_on"] >= today.isoformat())]
    return [program_view(row, today, actor) for row in sorted(active, key=lambda row: row["assigned_at"], reverse=True)]


@router.get("/programs")
async def programs(actor: Current, member_id: Identifier | None = None):
    actor.require("workouts")
    member = await actor.member(member_id)
    return await member_programs(actor, member["id"])


async def program_for(actor, key):
    row = await actor.store.get("workout_programs", actor.tenant_id, key)
    if not row:
        missing()
    await actor.member(row["member_id"])
    return row


def starts_on(row, zone):
    return date.fromisoformat(row["starts_on"]) if row.get("starts_on") else parse_time(row["assigned_at"]).astimezone(zone).date()


def routine_on(row, day):
    return next((revision for revision in reversed(row.get("revisions", [])) if revision["effective_on"] <= day.isoformat()), row)


def program_view(row, today, actor):
    revisions = row.get("revisions", [])
    upcoming = revisions[-1]["effective_on"] if revisions and revisions[-1]["effective_on"] > today.isoformat() else None
    first = starts_on(row, ZoneInfo(actor.tenant["timezone"]))
    routine = revisions[-1] if revisions and not actor.customer else routine_on(row, max(first, today))
    return {**{key: value for key, value in row.items() if key != "revisions"},
            **{key: routine[key] for key in ("title", "focus", "level", "notes", "cadence", "exercises") if key in routine},
            "pending_update_on": upcoming}


def exercises_for(row, day, zone):
    starts = starts_on(row, zone)
    if day < starts or row.get("ends_on") and day.isoformat() > row["ends_on"]:
        return []
    routine = routine_on(row, day)
    number = (day - starts).days % CYCLE_DAYS.get(routine.get("cadence"), 1) + 1
    return [exercise for exercise in routine["exercises"] if exercise.get("day", 1) == number]


@router.put("/programs/{key}")
async def edit_program(key: Identifier, payload: ProgramEdit, actor: Current):
    staff(actor)
    await program_for(actor, key)
    today = local_today(actor.tenant)
    zone = ZoneInfo(actor.tenant["timezone"])

    def edit(old):
        if old["version"] != payload.version:
            raise Conflict("Workout changed. Refresh it before editing.")
        if old["status"] != "active" or old.get("ends_on") and old["ends_on"] < today.isoformat():
            raise Conflict("Only current or scheduled workouts can be edited")
        first = starts_on(old, zone)
        ends = payload.ends_on.isoformat() if payload.ends_on else None
        if "ends_on" not in payload.model_fields_set:
            ends = old.get("ends_on")
        if ends and ends < max(first, today).isoformat():
            raise HTTPException(422, "Choose an end date on or after the start date and today")
        effective = max(first, today + timedelta(days=1)).isoformat()
        revisions = [revision for revision in old.get("revisions", []) if revision["effective_on"] < effective]
        if not ends or effective <= ends:
            revisions.append({**payload.model_dump(exclude={"version", "ends_on"}), "effective_on": effective})
        return {**old, "ends_on": ends, "revisions": revisions}

    row = await actor.store.change("workout_programs", actor.tenant_id, key, edit)
    result = program_view(row, today, actor)
    await audit(actor.store, actor.tenant_id, actor.user["id"], "workout.assignment_updated", key, member_id=row["member_id"])
    return result


@router.put("/plans/{key}")
async def edit_plan(key: Identifier, payload: PlanEdit, actor: Current):
    staff(actor)
    row = await actor.store.get("workout_plans", actor.tenant_id, key)
    if not row:
        missing()
    await actor.member(row["member_id"])

    def edit(old):
        if old["version"] != payload.version:
            raise Conflict("Workout plan changed. Refresh it before editing.")
        return {**old, **payload.model_dump(exclude={"version", "member_id"}), "updated_at": stamp()}

    return await actor.store.change("workout_plans", actor.tenant_id, key, edit)


def logged_day(row, zone):
    return row.get("workout_on") or parse_time(row["created_at"]).astimezone(zone).date().isoformat()


def daily_key(program_id, day):
    return "program-" + uuid5(NAMESPACE_URL, f"{program_id}/{day}").hex


@router.get("/schedule")
async def workout_schedule(actor: Current, member_id: Identifier | None = None, starts_on: date | None = None,
                           days: int = Query(7, ge=1, le=31)):
    actor.require("workouts")
    member = await actor.member(member_id)
    today = local_today(actor.tenant)
    first = starts_on or today
    try:
        first + timedelta(days=days - 1)
    except OverflowError:
        raise HTTPException(422, "Choose an earlier schedule date") from None
    zone = ZoneInfo(actor.tenant["timezone"])
    programs = await actor.store.find("workout_programs", actor.tenant_id, member_id=member["id"])
    logs = await actor.store.find("workout_sessions", actor.tenant_id, member_id=member["id"])
    checks = await actor.store.find("workout_checklists", actor.tenant_id, member_id=member["id"])
    completed = {(row["program_id"], logged_day(row, zone)): row for row in logs if row.get("program_id")}
    checklists = {(row["program_id"], row["date"], row["assigned_at"]): row["exercises"] for row in checks}
    schedule = []
    total = count = 0
    for offset in range(days):
        day = first + timedelta(days=offset)
        iso = day.isoformat()
        workouts = []
        for program in programs:
            log = completed.get((program["id"], iso))
            if log:
                workouts.append({"id": program["id"], "title": log["title"], "exercises": log.get("exercises", []),
                                 "completed": True, "minutes": log["minutes"],
                                 "checked_exercises": list(range(len(log.get("exercises", []))))})
                count += 1
            elif program["status"] == "active":
                exercises = exercises_for(program, day, zone)
                if exercises:
                    workouts.append({"id": program["id"], "title": routine_on(program, day)["title"], "exercises": exercises,
                                     "completed": False, "minutes": sum(item["minutes"] for item in exercises),
                                     "checked_exercises": checklists.get((program["id"], iso, program["assigned_at"]), [])})
        total += len(workouts)
        schedule.append({"date": iso, "workouts": workouts})
    return {"today": today.isoformat(), "days": schedule, "completed": count, "remaining": total - count, "total": total}


@router.put("/programs/{key}/days/{day}/exercises/{index}")
async def check_exercise(key: Identifier, day: date, index: int, payload: ExerciseCheck, actor: Current):
    actor.require("workouts")
    if not actor.customer:
        deny("Members can check off their own exercises")
    program = await program_for(actor, key)
    if day > local_today(actor.tenant):
        raise HTTPException(422, "Exercises can be checked off on or after the scheduled day")
    zone = ZoneInfo(actor.tenant["timezone"])
    if program["status"] != "active":
        raise Conflict("This workout is no longer assigned")
    exercises = exercises_for(program, day, zone)
    if not 0 <= index < len(exercises):
        missing("This exercise is not scheduled for that day")
    iso = day.isoformat()
    logs = await actor.store.find("workout_sessions", actor.tenant_id, member_id=program["member_id"], program_id=key)
    if any(logged_day(log, zone) == iso for log in logs):
        raise Conflict("This workout is already complete")
    checklist_key = daily_key(key, iso)
    await actor.store.ensure("workout_checklists", actor.tenant_id, checklist_key, {
        "member_id": program["member_id"], "branch_id": program["branch_id"], "program_id": key, "date": iso,
        "assigned_at": program["assigned_at"], "created_at": stamp(), "exercises": [],
    })

    def update(old):
        checks = set(old["exercises"]) if old["assigned_at"] == program["assigned_at"] else set()
        if payload.completed:
            checks.add(index)
        else:
            checks.discard(index)
        return {**old, "assigned_at": program["assigned_at"], "exercises": sorted(checks)}

    checklist = await actor.store.change("workout_checklists", actor.tenant_id, checklist_key, update)
    return {"checked_exercises": checklist["exercises"]}


@router.delete("/programs/{key}", status_code=204)
async def unassign_program(key: Identifier, actor: Current):
    staff(actor)
    await program_for(actor, key)
    await actor.store.change("workout_programs", actor.tenant_id, key,
                             lambda old: {**old, "status": "removed", "removed_at": stamp()})
    await audit(actor.store, actor.tenant_id, actor.user["id"], "workout.unassigned", key)


@router.post("/programs/complete", status_code=201)
async def complete_program(payload: Completion, actor: Current):
    actor.require("workouts")
    row = await program_for(actor, payload.assignment_id)
    today = local_today(actor.tenant)
    day = payload.workout_on or today
    if day > today:
        raise HTTPException(422, "A workout can be completed on or after its scheduled day")
    zone = ZoneInfo(actor.tenant["timezone"])
    key = daily_key(row["id"], day.isoformat())
    sessions = await actor.store.find("workout_sessions", actor.tenant_id, member_id=row["member_id"], program_id=row["id"])
    existing = next((item for item in sessions if logged_day(item, zone) == day.isoformat()), None)
    if not existing:
        if row["status"] != "active":
            raise Conflict("This workout is no longer assigned")
        exercises = exercises_for(row, day, zone)
        if not exercises:
            raise Conflict("No workout is scheduled for this day")
        existing = await actor.store.ensure("workout_sessions", actor.tenant_id, key, {
            "title": routine_on(row, day)["title"], "sets": sum(item["sets"] for item in exercises), "reps": 0, "load_kg": 0,
            "minutes": payload.minutes, "notes": payload.notes, "program_id": row["id"],
            "exercises": exercises, "member_id": row["member_id"], "branch_id": row["branch_id"],
            "created_at": stamp(), "workout_on": day.isoformat(),
        })
    if existing["minutes"] != payload.minutes or existing["notes"] != payload.notes:
        raise Conflict("This completion was already recorded with different details")
    return existing
