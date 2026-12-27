from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, model_validator

from .auth import Current
from .domain import ACTIVE_MEMBER, Identifier, Input, Label, audit, deny, local_today, missing, stamp
from .food_reference import food_record
from .in_app import member_accounts, notify
from .operations import assignment_candidates
from .store import Conflict

router = APIRouter(prefix="/nutrition", tags=["Nutrition"])
Cadence = Literal["daily", "weekly", "monthly"]
MealSlot = Literal["breakfast", "morning_snack", "lunch", "afternoon_snack", "dinner", "evening_snack"]
MealStatus = Literal["planned", "completed", "skipped"]
SLOTS = ("breakfast", "morning_snack", "lunch", "afternoon_snack", "dinner", "evening_snack")
CYCLE_DAYS = {"daily": 1, "weekly": 7, "monthly": 31}


class Food(Input):
    name: str = Field(default="", max_length=700)
    portion: str = Field(default="", max_length=80)
    fdc_id: int | None = Field(default=None, gt=0)
    grams: float | None = Field(default=None, ge=0.1, le=10000, allow_inf_nan=False)

    @model_validator(mode="after")
    def verify_portion(self):
        if self.fdc_id is None and self.grams is None and self.name:
            return self
        if self.fdc_id is None or self.grams is None:
            raise ValueError("Choose a food from the reference list and enter its weight")
        record = food_record(self.fdc_id)
        if record is None:
            raise ValueError("Food is unavailable in the USDA reference")
        self.name = record[0]
        self.portion = "1 kg" if self.grams == 1000 else f"{self.grams:g} g"
        return self


MEAL_NUTRIENTS = {"calories": ("1008", "2047", "2048"), "protein_g": ("1003",),
                  "carbs_g": ("1005",), "fat_g": ("1004",)}


class Meal(Input):
    day: int = Field(ge=1, le=31)
    slot: MealSlot
    title: Label
    foods: list[Food] = Field(min_length=1, max_length=16)
    calories: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    protein_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    carbs_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    fat_g: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    notes: str = Field(default="", max_length=400)

    @model_validator(mode="after")
    def calculate_totals(self):
        if not any(food.fdc_id is not None for food in self.foods):
            return self
        sources = [(food_record(food.fdc_id)[2], food.grams) for food in self.foods if food.fdc_id is not None]
        for field, alternatives in MEAL_NUTRIENTS.items():
            values = []
            for amounts, grams in sources:
                value = next((amounts[key] for key in alternatives if key in amounts), None)
                if isinstance(value, (float, int)):
                    values.append(Decimal(str(value)) * Decimal(str(grams)) / 100)
            setattr(self, field, float(sum(values)) if len(values) == len(self.foods) else None)
        return self


class NutritionTemplateInput(Input):
    title: Label
    cadence: Cadence
    focus: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=500)
    meals: list[Meal] = Field(min_length=1, max_length=186)

    @model_validator(mode="after")
    def validate_schedule(self):
        slots = {(meal.day, meal.slot) for meal in self.meals}
        if len(slots) != len(self.meals):
            raise ValueError("Each day can have one meal per meal time. Add multiple foods to the meal.")
        if any(day > CYCLE_DAYS[self.cadence] for day, _ in slots):
            raise ValueError("A meal is scheduled outside the template cycle")
        return self


class NutritionTemplateEdit(NutritionTemplateInput):
    version: int = Field(ge=0)


class NutritionTemplateStatus(Input):
    version: int = Field(ge=1)
    archived: bool


class NutritionAssignmentInput(Input):
    member_ids: list[Identifier] = Field(min_length=1, max_length=50)
    starts_on: date | None = None
    ends_on: date | None = None
    note: str = Field(default="", max_length=400)


class NutritionAssignmentEdit(Input):
    version: int = Field(ge=1)
    starts_on: date | None = None
    ends_on: date | None = None
    note: str = Field(default="", max_length=400)


class NutritionAssignmentVersion(Input):
    version: int = Field(ge=1)


class MealTracking(Input):
    assignment_id: Identifier
    status: MealStatus
    note: str = Field(default="", max_length=300)


STARTER_DAYS = (
    ("Oats and fruit", ("Oats", "Banana", "Plain yogurt"), "Dal rice bowl", ("Lentils", "Rice", "Cucumber"),
     "Chana and vegetables", ("Chickpeas", "Mixed vegetables", "Roti")),
    ("Idli and sambar", ("Idli", "Sambar"), "Vegetable and paneer wrap", ("Roti", "Paneer", "Vegetables"),
     "Lentil and vegetable bowl", ("Lentils", "Millet", "Spinach")),
    ("Poha and fruit", ("Poha", "Peas", "Seasonal fruit"), "Rajma and rice", ("Kidney beans", "Rice", "Carrots"),
     "Tofu stir-fry", ("Tofu", "Mixed vegetables", "Rice")),
)


def starter(title, cadence):
    meals = []
    for day in range(1, CYCLE_DAYS[cadence] + 1):
        ideas = STARTER_DAYS[(day - 1) % len(STARTER_DAYS)]
        meals.extend(Meal(day=day, slot=slot, title=ideas[i * 2],
                          foods=[Food(name=food) for food in ideas[i * 2 + 1]]).model_dump()
                     for i, slot in enumerate(("breakfast", "lunch", "dinner")))
    return {"title": title, "cadence": cadence, "focus": "Vegetarian", "notes": "Customize foods and portions before assigning.",
            "meals": meals, "built_in": True, "archived": False, "version": 0}


STARTERS = {
    "starter-daily": starter("Everyday vegetarian meals", "daily"),
    "starter-weekly": starter("Weekly meal rotation", "weekly"),
    "starter-monthly": starter("Monthly meal-prep rotation", "monthly"),
}


def staff(actor):
    actor.require("nutrition")
    if actor.customer:
        deny()


def check_version(previous, version):
    if previous["version"] != version:
        raise Conflict("This plan changed. Reopen the editor to load its current version.")


async def template_for(actor, key):
    row = await actor.store.get("nutrition_templates", actor.tenant_id, key)
    if not row and key in STARTERS:
        return {**STARTERS[key], "id": key}
    if not row:
        missing("Meal plan template is unavailable")
    return row


def check_template_owner(actor, template):
    if actor.coach and not template.get("built_in") and template["created_by"] != actor.user["id"]:
        deny("Copy this template to make your own changes")


@router.get("/templates")
async def templates(actor: Current):
    staff(actor)
    stored = {row["id"]: row for row in await actor.store.find("nutrition_templates", actor.tenant_id)}
    custom = [row for key, row in stored.items() if key not in STARTERS]
    return [*sorted(custom, key=lambda row: row["title"].casefold()),
            *[stored.get(key, {**template, "id": key}) for key, template in STARTERS.items()]]


@router.post("/templates", status_code=201)
async def create_template(payload: NutritionTemplateInput, actor: Current):
    staff(actor)
    return await actor.store.add("nutrition_templates", actor.tenant_id, {
        **payload.model_dump(), "created_by": actor.user["id"], "created_at": stamp(), "archived": False,
    })


@router.put("/templates/{key}")
async def edit_template(key: Identifier, payload: NutritionTemplateEdit, actor: Current):
    staff(actor)
    values = payload.model_dump(exclude={"version"})
    if key in STARTERS and payload.version == 0:
        try:
            return await actor.store.add("nutrition_templates", actor.tenant_id, {
                **values, "created_by": actor.user["id"], "created_at": stamp(), "built_in": True, "archived": False,
            }, key)
        except Conflict:
            raise Conflict("This plan changed. Reopen the editor to load its current version.") from None

    def edit(old):
        check_template_owner(actor, old)
        check_version(old, payload.version)
        if old["archived"]:
            raise Conflict("Restore this template before editing it")
        return {**old, **values, "updated_at": stamp()}

    row = await actor.store.change("nutrition_templates", actor.tenant_id, key, edit)
    if not row:
        missing("Meal plan template is unavailable")
    return row


@router.patch("/templates/{key}/status")
async def template_status(key: Identifier, payload: NutritionTemplateStatus, actor: Current):
    staff(actor)

    def edit(old):
        check_template_owner(actor, old)
        check_version(old, payload.version)
        return {**old, "archived": payload.archived, "updated_at": stamp()}

    row = await actor.store.change("nutrition_templates", actor.tenant_id, key, edit)
    if not row:
        missing("Meal plan template is unavailable")
    return row


@router.get("/assignable-members")
async def assignable_members(actor: Current, q: str = Query("", max_length=100), branch: Identifier | None = None,
                             offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=100)):
    staff(actor)
    return await assignment_candidates(actor, q, branch, offset, limit)


def snapshot(template, starts):
    return {**{field: template[field] for field in ("title", "cadence", "focus", "notes", "meals")},
            "template_version": template["version"], "effective_on": starts}


def overlaps(row, starts, ends):
    return (not row.get("cancelled_on") and (not ends or row["starts_on"] <= ends)
            and (not row["ends_on"] or starts <= row["ends_on"]))


def assignment_state(row, today):
    if row.get("cancelled_on"):
        return "cancelled"
    if row["starts_on"] > today:
        return "scheduled"
    return "ended" if row["ends_on"] and row["ends_on"] < today else "active"


def assignment_summary(row, today):
    revisions = row["revisions"]
    active = next((revision for revision in reversed(revisions) if revision["effective_on"] <= today), revisions[0])
    return {**{key: value for key, value in row.items() if key != "revisions"},
            "title": active["title"], "cadence": active["cadence"], "status": assignment_state(row, today),
            "template_version": revisions[-1]["template_version"],
            "next_update_on": revisions[-1]["effective_on"] if len(revisions) > 1 and revisions[-1]["effective_on"] > today else None}


@router.post("/templates/{key}/assign")
async def assign_template(key: Identifier, payload: NutritionAssignmentInput, actor: Current):
    staff(actor)
    template = await template_for(actor, key)
    if template["archived"]:
        raise Conflict("Restore this meal plan template before assigning it")
    today = local_today(actor.tenant)
    start = payload.starts_on or today
    if start < today or (payload.ends_on and start > payload.ends_on):
        raise HTTPException(422, "Choose a start date from today and an end date on or after it")
    starts, ends = start.isoformat(), payload.ends_on.isoformat() if payload.ends_on else None
    members = [await actor.member(key) for key in dict.fromkeys(payload.member_ids)]
    if any(member["status"] not in ACTIVE_MEMBER for member in members):
        raise HTTPException(422, "Choose active or trial members")
    assigned, unavailable = [], []
    for member in members:
        member_id = member["id"]
        entry = {"id": uuid4().hex, "template_id": template["id"], "starts_on": starts, "ends_on": ends,
                 "note": payload.note, "revisions": [snapshot(template, starts)], "assigned_by": actor.user["id"], "version": 1}
        await actor.store.ensure("nutrition_assignments", actor.tenant_id, member_id, {
            "member_id": member_id, "branch_id": member["branch_id"], "assignments": [], "created_at": stamp(),
        })

        def add(old):
            for row in old["assignments"]:
                if overlaps(row, starts, ends):
                    if (row["template_id"], row["starts_on"], row["ends_on"], row["note"]) == (
                            key, starts, ends, payload.note):
                        return old
                    raise Conflict("A meal plan already covers these dates")
            return {**old, "assignments": [*old["assignments"], entry]}

        try:
            state = await actor.store.change("nutrition_assignments", actor.tenant_id, member_id, add)
        except Conflict as error:
            unavailable.append({"member_id": member_id, "name": member["name"], "reason": str(error)})
            continue
        result = next(row for row in state["assignments"] if overlaps(row, starts, ends))
        if "notifications" in actor.features:
            for account in await member_accounts(actor.store, actor.tenant_id, {member_id}):
                await notify(actor.store, actor.tenant_id, account["id"], "nutrition/" + result["id"],
                             subject="New meal plan", body=template["title"] + " starts on " + starts + ".", link="nutrition")
        assigned.append({"member_id": member_id, "name": member["name"],
                         "assignment": assignment_summary(result, today.isoformat())})
    return {"assigned": assigned, "unavailable": unavailable}


@router.get("/assignments")
async def assignments(actor: Current, member_id: Identifier | None = None):
    actor.require("nutrition")
    member = await actor.member(member_id)
    record = await actor.store.get("nutrition_assignments", actor.tenant_id, member["id"])
    today = local_today(actor.tenant).isoformat()
    rows = sorted((record or {}).get("assignments", []), key=lambda row: row["starts_on"], reverse=True)
    return [assignment_summary(row, today) for row in rows]


async def change_assignment(actor, member_id, key, version, update):
    staff(actor)
    await actor.member(member_id)
    today = local_today(actor.tenant).isoformat()

    def change(old):
        row = next((entry for entry in old["assignments"] if entry["id"] == key), None)
        if not row:
            missing()
        check_version(row, version)
        if assignment_state(row, today) not in {"active", "scheduled"}:
            raise Conflict("Only active or scheduled assignments can be changed")
        updated = update(row, today)
        if not updated.get("cancelled_on") and any(
                item["id"] != key and overlaps(item, updated["starts_on"], updated["ends_on"])
                for item in old["assignments"]):
            raise Conflict("These dates overlap another assigned meal plan")
        result = {**updated, "version": row["version"] + 1}
        return {**old, "assignments": [result if item["id"] == key else item for item in old["assignments"]]}

    state = await actor.store.change("nutrition_assignments", actor.tenant_id, member_id, change)
    if not state:
        missing()
    result = next(row for row in state["assignments"] if row["id"] == key)
    return assignment_summary(result, today)


@router.patch("/assignments/{member_id}/{key}")
async def edit_assignment(member_id: Identifier, key: Identifier, payload: NutritionAssignmentEdit, actor: Current):
    def update(row, today):
        starts = payload.starts_on.isoformat() if payload.starts_on else row["starts_on"]
        ends = payload.ends_on.isoformat() if payload.ends_on else None
        revisions = row["revisions"]
        if starts != row["starts_on"]:
            if row["starts_on"] <= today or starts < today:
                raise Conflict("Only future plans can move to a different start date")
            revisions = [{**revisions[-1], "effective_on": starts}]
        if ends and ends < max(starts, today):
            raise HTTPException(422, "Choose an end date on or after the start and today")
        return {**row, "starts_on": starts, "ends_on": ends, "note": payload.note, "revisions": revisions}

    return await change_assignment(actor, member_id, key, payload.version, update)


@router.post("/assignments/{member_id}/{key}/end")
async def end_assignment(member_id: Identifier, key: Identifier, payload: NutritionAssignmentVersion, actor: Current):
    def update(row, today):
        return {**row, "cancelled_on": today} if row["starts_on"] > today else {**row, "ends_on": today}

    return await change_assignment(actor, member_id, key, payload.version, update)


@router.post("/assignments/{member_id}/{key}/refresh")
async def refresh_assignment(member_id: Identifier, key: Identifier, payload: NutritionAssignmentVersion, actor: Current):
    staff(actor)
    await actor.member(member_id)
    state = await actor.store.get("nutrition_assignments", actor.tenant_id, member_id)
    current = next((row for row in (state or {}).get("assignments", []) if row["id"] == key), None)
    if not current:
        missing()
    template = await template_for(actor, current["template_id"])
    if template["archived"]:
        raise Conflict("Restore the template before updating this assignment")

    def update(row, today):
        effective = max(row["starts_on"], (date.fromisoformat(today) + timedelta(days=1)).isoformat())
        if row["ends_on"] and effective > row["ends_on"]:
            raise Conflict("This plan ends before the update can take effect")
        revisions = [revision for revision in row["revisions"] if revision["effective_on"] < effective]
        return {**row, "revisions": [*revisions, snapshot(template, effective)]}

    return await change_assignment(actor, member_id, key, payload.version, update)


def cycle_day(cadence, anchor, day):
    if cadence == "daily":
        return 1
    if cadence == "weekly":
        return (day - anchor).days % 7 + 1
    month_start = date(day.year, day.month, min(anchor.day, monthrange(day.year, day.month)[1]))
    if day < month_start:
        prior = day.replace(day=1) - timedelta(days=1)
        month_start = prior.replace(day=min(anchor.day, prior.day))
    return (day - month_start).days + 1


def day_plan(state, day):
    iso = day.isoformat()
    row = next((item for item in (state or {}).get("assignments", []) if
                item["starts_on"] <= iso and overlaps(item, iso, iso)), None)
    if not row:
        return None
    current = next(revision for revision in reversed(row["revisions"]) if revision["effective_on"] <= iso)
    number = cycle_day(current["cadence"], date.fromisoformat(row["starts_on"]), day)
    return {"id": row["id"], "title": current["title"], "cadence": current["cadence"], "cycle_day": number,
            "notes": current["notes"], "note": row["note"],
            "meals": sorted((meal for meal in current["meals"] if meal["day"] == number),
                            key=lambda meal: SLOTS.index(meal["slot"]))}


async def meal_schedule(actor, member, first, days):
    try:
        last = first + timedelta(days=days - 1)
    except OverflowError:
        raise HTTPException(422, "Choose an earlier schedule date") from None
    today = local_today(actor.tenant)
    state = await actor.store.get("nutrition_assignments", actor.tenant_id, member["id"])
    tracked = actor.customer or bool(member.get("progress_consent"))
    logs = await actor.store.find("nutrition_logs", actor.tenant_id, member_id=member["id"]) if tracked else []
    entries = {row["date"]: row for row in logs if first.isoformat() <= row["date"] <= last.isoformat()}
    result = []
    for offset in range(days):
        day = first + timedelta(days=offset)
        iso = day.isoformat()
        plan = day_plan(state, day)
        if plan:
            log = entries.get(iso, {})
            tracked_meals = log.get("meals", {}) if log.get("assignment_id") == plan["id"] else {}
            plan["meals"] = [{**meal, "tracking": tracked_meals.get(meal["slot"])} for meal in plan["meals"]]
        result.append({"date": iso, "plan": plan})
    elapsed = [meal for day in result if day["date"] <= today.isoformat() and day["plan"] for meal in day["plan"]["meals"]]
    completed = sum((meal["tracking"] or {}).get("status") == "completed" for meal in elapsed)
    skipped = sum((meal["tracking"] or {}).get("status") == "skipped" for meal in elapsed)
    return {"today": today.isoformat(), "days": result, "tracked": tracked, "completed": completed, "skipped": skipped,
            "remaining": len(elapsed) - completed - skipped}


@router.get("/schedule")
async def nutrition_schedule(actor: Current, member_id: Identifier | None = None, starts_on: date | None = None,
                             days: int = Query(7, ge=1, le=31)):
    actor.require("nutrition")
    member = await actor.member(member_id)
    return await meal_schedule(actor, member, starts_on or local_today(actor.tenant), days)


@router.put("/tracking/{day}/{slot}")
async def update_tracking(day: date, slot: MealSlot, payload: MealTracking, actor: Current):
    actor.require("nutrition")
    if not actor.customer:
        deny("Use your member account to record your meals")
    if day > local_today(actor.tenant):
        raise HTTPException(422, "Future meals can be tracked on the scheduled day")
    member = await actor.member()
    member_id, iso = member["id"], day.isoformat()
    state = await actor.store.get("nutrition_assignments", actor.tenant_id, member_id)
    plan = day_plan(state, day)
    if not plan or plan["id"] != payload.assignment_id or not any(meal["slot"] == slot for meal in plan["meals"]):
        missing("This scheduled meal is no longer available")
    key = f"{member_id}-{iso}"
    await actor.store.ensure("nutrition_logs", actor.tenant_id, key, {
        "member_id": member_id, "branch_id": member["branch_id"], "date": iso, "assignment_id": plan["id"],
        "meals": {}, "created_at": stamp(),
    })
    entry = {"status": payload.status, "note": payload.note, "updated_at": stamp()}

    def track(old):
        meals = dict(old["meals"]) if old["assignment_id"] == plan["id"] else {}
        if payload.status == "planned" and not payload.note:
            meals.pop(slot, None)
        else:
            meals[slot] = entry
        return {**old, "assignment_id": plan["id"], "meals": meals}

    await actor.store.change("nutrition_logs", actor.tenant_id, key, track)
    return entry
