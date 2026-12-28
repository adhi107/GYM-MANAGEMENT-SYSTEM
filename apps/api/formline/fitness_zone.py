"""Membership rates from the Fitness Zone Attili price flyer."""

import json
from pathlib import Path

from .domain import stamp

SLUG = "fitness-zone-attili"
NAME = "Fitness Zone Attili"
BRANCH = {"id": "main", "name": "Attili"}
_RATE_FILE = "fitness_zone_rates.json"
_PACKAGED_RATES = Path(__file__).resolve().with_name(_RATE_FILE)
_RATE_PATH = (_PACKAGED_RATES if _PACKAGED_RATES.is_file() else
              _PACKAGED_RATES.parent / "../../../packages/shared-types" / _RATE_FILE)
RATES = json.loads(_RATE_PATH.read_text(encoding="utf-8"))
ACCENT = RATES["accent"]


def flyer_plans():
    plans = []
    for offering in RATES["offerings"]:
        for duration, price in zip(RATES["terms"], offering["prices"], strict=True):
            months, days = duration["months"], duration["days"]
            term = f"{months} month" + ("s" if months != 1 else "")
            name = offering["name"]
            plans.append({
                "id": f"{offering['key']}-{months}m", "name": f"{name} · {term}", "collection": name,
                "term": term, "description": offering["description"], "duration_days": days, "duration_months": months,
                "price_minor": price * 100, "joining_fee_minor": 0,
            })
    return plans


async def install_flyer_plans(store):
    for plan in flyer_plans():
        key = plan.pop("id")
        await store.ensure("membership_plans", SLUG, key, {**plan, "created_at": stamp()})
