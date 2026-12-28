"""Read-only nutrient values per 100 g as published by USDA FoodData Central."""

import gzip
import json
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Query

from .auth import Current
from .domain import deny, missing


router = APIRouter(prefix="/nutrition/foods", tags=["Food reference"])
SEARCH_WORDS = re.compile(r"[^\W_]+")


@lru_cache(maxsize=1)
def reference():
    with gzip.open(Path(__file__).with_name("food_reference.json.gz"), "rt", encoding="utf-8") as stream:
        data = json.load(stream)
    labels = []
    for key, record in data["foods"].items():
        name = record[0].casefold()
        labels.append((key, name, "".join(SEARCH_WORDS.findall(name))))
    return data["foods"], data["nutrients"], labels


def ready_account(actor):
    if actor.user["must_change_password"]:
        deny("Change your temporary password first")


def food_record(fdc_id):
    return reference()[0].get(str(fdc_id))


@router.get("")
def food_search(actor: Current, q: str = Query("", max_length=100), offset: int = Query(0, ge=0)):
    ready_account(actor)
    foods, _, labels = reference()
    query = q.strip().casefold()
    words = SEARCH_WORDS.findall(query)
    compact_query = "".join(words)
    if query:
        matches = [(key, name, compact) for key, name, compact in labels
                   if words and (compact_query in compact or all(word in name for word in words))]
        matches.sort(key=lambda match: (not match[2].startswith(compact_query), query not in match[1], len(match[1]), match[1]))
    else:
        matches = sorted(labels, key=lambda match: match[1])
    return {"total": len(matches), "items": [
        {"id": int(key), "name": foods[key][0], "dataset": foods[key][1]} for key, _, _ in matches[offset:offset+24]
    ]}


@router.get("/{fdc_id}")
def food_detail(fdc_id: int, actor: Current):
    ready_account(actor)
    foods, nutrients, _ = reference()
    record = foods.get(str(fdc_id))
    if not record:
        missing("Food is unavailable in this USDA reference")
    name, dataset, amounts = record
    rows = []
    for key in sorted(amounts, key=lambda key: (nutrients[key][2], nutrients[key][0])):
        amount = amounts[key]
        value, limit = amount if isinstance(amount, list) else (amount, None)
        label, unit, _ = nutrients[key]
        rows.append({"id": int(key), "name": label, "unit": unit, "per_100_g": value, "quantification_limit": limit})
    return {"id": fdc_id, "name": name, "dataset": dataset, "nutrients": rows}
