"""Seed the Fitness Zone workspace and optional demonstration data."""

import asyncio
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .auth import create_user
from .branding import logo_png
from .config import settings
from .domain import TenantInput, local_today, now, stamp
from .fitness_zone import BRANCH as FITNESS_ZONE_BRANCH, NAME as FITNESS_ZONE_NAME, SLUG as FITNESS_ZONE_SLUG
from .fitness_zone import ACCENT as FITNESS_ZONE_ACCENT, install_flyer_plans
from .platform import default_plans, provision
from .store import PLATFORM, Conflict, Store

DEMO_TENANT = "elite-fitness"
FITNESS_ZONE_LOGO = "fitness-zone-attili-logo.jpg"
FITNESS_ZONE_LOGO_ID = "fitness-zone-attili-logo"
NAMES = ["Maya Chen", "Arjun Mehta", "Sofia Reyes", "Theo Martin", "Priya Nair",
         "Jordan Lee", "Isabel Torres", "Nikhil Rao", "Amara King", "Daniel Park",
         "Leena Joseph", "Avery Brooks", "Gabriel Flores", "Noah Williams", "Samira Shah",
         "Emma Wilson", "Rohan Das", "Sienna Lewis", "Milan Patel", "Elena Novak",
         "Zoe Thomas", "Jay Singh", "Cameron Young", "Kiran Iyer", "Alex Morgan",
         "Taylor Scott", "Tara Sen", "Rowan Ellis", "Kai Walker", "Luca Costa"]


async def fitness_zone_data(store: Store, *, create_missing: bool):
    slug = FITNESS_ZONE_SLUG
    tenant = await store.get("tenants", PLATFORM, slug)
    if tenant is None:
        if not create_missing:
            return
        tenant = await store.ensure("tenants", PLATFORM, slug, {
            "slug": slug, "name": FITNESS_ZONE_NAME, "accent": FITNESS_ZONE_ACCENT, "currency": "INR",
            "timezone": "Asia/Kolkata", "language": "en", "status": "provisioning", "seed_source": slug,
            "logo_id": FITNESS_ZONE_LOGO_ID, "created_at": stamp(),
        })
    if tenant["status"] != "provisioning":
        await install_flyer_plans(store)
        return
    if not create_missing or tenant.get("seed_source") != slug:
        return

    # Finish this seed's partial workspace before making it visible. Stable IDs let a restart resume safely.
    await store.ensure("branches", slug, FITNESS_ZONE_BRANCH["id"], {
        "name": FITNESS_ZONE_BRANCH["name"], "created_at": stamp(),
    })
    await store.ensure("tenant_subscriptions", slug, "current", {
        "plan_id": "professional", "expires_on": None, "grace_days": 0, "created_at": stamp(),
    })
    if not await store.get("tenant_assets", slug, FITNESS_ZONE_LOGO_ID):
        logo = Path(__file__).with_name(FITNESS_ZONE_LOGO)
        if not logo.is_file():
            logo = logo.parents[2] / "frontend" / "public" / FITNESS_ZONE_LOGO
        await store.ensure("tenant_assets", slug, FITNESS_ZONE_LOGO_ID, {
            "png": logo_png(logo.read_bytes()), "created_at": stamp(),
        })
    await install_flyer_plans(store)
    await store.change("tenants", PLATFORM, slug, lambda row: {**row, "status": "active"}
                       if row["status"] == "provisioning" and row.get("seed_source") == slug else row)


async def demo_data(store: Store):
    await default_plans(store)
    if not await store.get("tenants", PLATFORM, FITNESS_ZONE_SLUG):
        try:
            await provision(store, TenantInput(name=FITNESS_ZONE_NAME, slug=FITNESS_ZONE_SLUG,
                            branch_name=FITNESS_ZONE_BRANCH["name"], owner_name="Fitness Zone Owner",
                            owner_username="fitness-zone-owner", owner_password="development-only",
                            accent=FITNESS_ZONE_ACCENT), demo=True)
        except Conflict:
            if not await store.get("tenants", PLATFORM, FITNESS_ZONE_SLUG):
                raise
    payload = TenantInput(name="Elite Fitness", slug=DEMO_TENANT, owner_name="Alex Morgan",
                          owner_username="owner", owner_password="development-only")
    tenant = await store.get("tenants", PLATFORM, DEMO_TENANT)
    if not tenant:
        try:
            tenant, _ = await provision(store, payload, demo=True)
        except Conflict:
            tenant = await store.get("tenants", PLATFORM, DEMO_TENANT)
    for workspace, username, name, role, member_id in (
        (PLATFORM, "superadmin", "Taylor Shaw", "superadmin", None),
        (DEMO_TENANT, "trainer", "Jordan Blake", "trainer", None),
        (DEMO_TENANT, "customer", "Maya Chen", "customer", "maya"),
    ):
        if not await store.get("users", workspace, username):
            try:
                await create_user(store, workspace, username, "12345", name, role, member_id, demo=True)
            except Conflict:
                if not await store.get("users", workspace, username):
                    raise
    today = local_today(tenant)
    zone = ZoneInfo(tenant["timezone"])
    currency = tenant["currency"]
    plans = [
        ("monthly", "Month to month", 30, 249900, "Full gym access and group classes"),
        ("annual", "Annual performance", 365, 2399900, "A full year of training and group classes"),
        ("drop-in", "Day pass", 1, 49900, "One day of access to the main branch"),
    ]
    for key, label, days, minor, description in plans:
        await store.ensure("membership_plans", DEMO_TENANT, key, {
            "name": label, "duration_days": days, "price_minor": minor, "joining_fee_minor": 0,
            "description": description, "created_at": stamp(),
        })

    for index, name in enumerate(NAMES):
        key = "maya" if index == 0 else f"member-{index:02}"
        joined = today - timedelta(days=146 if index == 0 else (index * 13 + 5) % 140)
        status = "inactive" if index in {12, 19, 27} else "active"
        await store.ensure("members", DEMO_TENANT, key, {
            "name": name, "email": f"member{index}@example.test", "phone": "", "branch_id": "main",
            "trainer_id": "trainer" if index % 3 == 0 else None, "status": status,
            "joined_on": joined.isoformat(), "goal": "Build strength and train consistently" if index == 0 else "",
            "baseline_kg": 76.2 if index == 0 else None, "progress_consent": index == 0, "created_at": stamp(),
        })
        first = today - timedelta(days=12 if index == 0 else (index * 9) % 33)
        length = 365 if index % 6 == 4 else 30
        last = first + timedelta(days=length - 1)
        if status != "active":
            first = today - timedelta(days=65)
            last = first + timedelta(days=29)
        await store.ensure("memberships", DEMO_TENANT, key, {
            "branch_id": "main", "member_id": key, "created_at": stamp(), "records": [{
                "id": "seed-" + key, "tenant_id": DEMO_TENANT, "member_id": key, "member_name": name,
                "plan_id": "monthly" if length == 30 else "annual", "plan_name": "Month to month" if length == 30 else "Annual performance",
                "branch_id": "main", "starts_on": first.isoformat(), "ends_on": last.isoformat(),
                "price_minor": 249900 if length == 30 else 2399900, "freezes": [], "created_at": stamp(),
            }],
        })
        sessions = []
        pattern = (9, 18, 12, 23, 16, 26, 21, 14, 24, 19, 27, 17, 24, 29)
        for offset in reversed(range(14)):
            if (index * 7 + offset * 11) % len(NAMES) >= pattern[offset]:
                continue
            start = datetime.combine(today - timedelta(days=offset), time(6 + index % 11, index % 60), zone).astimezone(UTC)
            if not offset:
                start = now() - timedelta(minutes=7 + index * 5)
            duration = 1800 + (index * 11 % 55) * 60
            end = start + timedelta(seconds=duration)
            live = offset == 0 and index in {3, 6, 9} and end > now()
            if end > now() and not live:
                start = now() - timedelta(seconds=duration + index * 180 + 900)
                end = start + timedelta(seconds=duration)
            sessions.append({
                "id": f"seed-{key}-{offset}", "tenant_id": DEMO_TENANT, "member_id": key, "member_name": name,
                "branch_id": "main", "check_in": start.isoformat(), "check_out": None if live else end.isoformat(),
                "duration_seconds": None if live else duration, "source": "manual",
            })
        await store.ensure("attendance_sessions", DEMO_TENANT, key, {
            "member_id": key, "branch_id": "main", "sessions": sessions, "created_at": stamp(),
        })
        if status == "active":
            paid = datetime.combine(today - timedelta(days=index % min(today.day, 12)), time(8), zone).astimezone(UTC)
            await store.ensure("payments", DEMO_TENANT, "seed-" + key, {
                "member_id": key, "member_name": name, "branch_id": "main", "amount_minor": 249900,
                "currency": currency, "description": "Monthly membership", "source": "manual", "reference": "",
                "method": ("upi", "cash", "card")[index % 3], "created_at": min(paid, now()).isoformat(),
            })
    for index, (label, category, minor) in enumerate([
        ("Studio rent", "Facilities", 1900000), ("Cleaning supplies", "Operations", 165000),
        ("Equipment servicing", "Maintenance", 360000),
    ]):
        await store.ensure("expenses", DEMO_TENANT, f"expense-{index}", {
            "branch_id": "main", "description": label, "category": category, "amount_minor": minor,
            "incurred_on": (today - timedelta(days=min(today.day - 1, index))).isoformat(), "created_at": stamp(),
        })
    for i, value in enumerate((76.2, 75.8, 75.1, 74.6, 74.2, 73.9)):
        measured = datetime.combine(today - timedelta(days=(5-i)*9), time(7), zone).astimezone(UTC)
        await store.ensure("body_measurements", DEMO_TENANT, f"maya-{i}", {
            "branch_id": "main", "member_id": "maya", "metric": "weight", "unit": "kg", "value": value,
            "measured_at": min(measured, now()).isoformat(), "source": "measured", "entered_by": "customer",
            "notes": "", "created_at": stamp(),
        })
    await store.ensure("workout_plans", DEMO_TENANT, "maya-strength", {
        "branch_id": "main", "member_id": "maya", "title": "Full body strength",
        "sets": 3, "reps": 10, "load_kg": 16, "minutes": 45, "notes": "Dumbbell goblet squats and mobility",
        "created_at": stamp(),
    })
    for index, (title, instructor, capacity) in enumerate([
        ("Power & Conditioning", "Jordan Blake", 18), ("Mobility Flow", "Isabel Torres", 12),
        ("Strength Foundations", "Jordan Blake", 16),
    ]):
        starts = datetime.combine(today + timedelta(days=index + 1), time(17, 30), zone).astimezone(UTC)
        await store.ensure("classes", DEMO_TENANT, f"class-{index}", {
            "branch_id": "main", "title": title, "instructor": instructor, "capacity": capacity,
            "starts_at": starts.isoformat(), "booked": [], "created_at": stamp(),
        })
    await store.ensure("inventory_products", DEMO_TENANT, "shaker", {
        "branch_id": "main", "name": "Training shaker", "sku": "SHK-01", "quantity": 24,
        "price_minor": 54900, "reorder_at": 5, "movements": [], "created_at": stamp(),
    })
    await store.ensure("equipment", DEMO_TENANT, "rower", {
        "branch_id": "main", "name": "Air rower", "asset_code": "R-04", "status": "operational",
        "due_on": (today + timedelta(days=7)).isoformat(), "notes": "Annual service", "created_at": stamp(),
    })
    await store.ensure("notification_templates", DEMO_TENANT, "renewal", {
        "subject": "Membership renewal", "body": "Your membership is due for renewal soon.", "created_at": stamp(),
    })


async def main():
    config = settings()
    if not config.should_seed_fitness_zone and not config.demo:
        raise SystemExit("Enable FORMLINE_SEED_FITNESS_ZONE or FORMLINE_DEMO to run the seed")
    store = Store(config.database_url, config.database_name)
    try:
        await store.initialize()
        await default_plans(store)
        await fitness_zone_data(store, create_missing=config.should_seed_fitness_zone)
        if config.demo:
            await demo_data(store)
    finally:
        await store.close()


if __name__ == "__main__":
    asyncio.run(main())

