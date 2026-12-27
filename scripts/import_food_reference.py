"""Build the bundled USDA FoodData Central reference from official JSON ZIPs.

Download the Foundation, SR Legacy and FNDDS JSON releases at
https://fdc.nal.usda.gov/download-datasets/ and pass their ZIP paths here.
"""

import argparse
import gzip
import json
import math
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "apps" / "api" / "formline" / "food_reference.json.gz"
DATASETS = {"FoundationFoods": "Foundation Foods", "SRLegacyFoods": "SR Legacy", "SurveyFoods": "FNDDS"}


def read_foods(path):
    decoder = json.JSONDecoder()
    with ZipFile(path) as archive:
        source = next(name for name in archive.namelist() if name.endswith(".json"))
        with archive.open(source) as stream:
            header = stream.readline().decode("utf-8-sig").strip()
            dataset = DATASETS[header.split('"')[1]]
            for raw in stream:
                line = raw.strip()
                if line.startswith(b"{"):
                    food, _ = decoder.raw_decode(line.decode("utf-8"))
                    yield dataset, food


def build(paths):
    foods = {}
    nutrients = {}
    for path in paths:
        for dataset, food in read_foods(path):
            amounts = {}
            for row in food["foodNutrients"]:
                amount = row.get("amount")
                nutrient = row.get("nutrient")
                if nutrient and isinstance(amount, (int, float)) and math.isfinite(amount) and amount >= 0:
                    key = nutrient["id"]
                    nutrients[key] = (nutrient["name"], nutrient["unitName"], nutrient.get("rank") or 0)
                    limit = row.get("loq")
                    amounts.setdefault(key, [amount, limit] if isinstance(limit, (int, float)) and amount < limit else amount)
            if amounts:
                foods[food["fdcId"]] = (food["description"], dataset, amounts)
    if not foods:
        raise ValueError("The downloaded archives did not contain quantified foods")
    return {"foods": foods, "nutrients": nutrients}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", nargs="+", type=Path)
    args = parser.parse_args()
    reference = build(args.archives)
    packed = json.dumps(reference, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    DESTINATION.write_bytes(gzip.compress(packed, compresslevel=9, mtime=0))
    print(f"{len(reference['foods']):,} USDA foods, {len(reference['nutrients'])} nutrient types")
