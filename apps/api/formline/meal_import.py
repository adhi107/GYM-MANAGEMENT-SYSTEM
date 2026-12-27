"""Turn uploaded meal tables into a draft that staff can review before saving."""

import csv
import json
import re
from functools import lru_cache
from io import BytesIO, StringIO
from pathlib import PurePath
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

import xlrd
from defusedxml.common import DefusedXmlException
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, ValidationError

from .auth import Current
from .food_reference import food_record, reference
from .nutrition import CYCLE_DAYS, SLOTS, Food, NutritionTemplateInput, staff


router = APIRouter(prefix="/nutrition/templates", tags=["Nutrition"])
MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 3200
MAX_COLUMNS = 48
MAX_EXPANDED_BYTES = 32 * 1024 * 1024
FILE_TYPES = {".xlsx", ".xls", ".csv", ".tsv", ".json"}
DAY_NAMES = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
SLOT_NAMES = {slot.replace("_", ""): slot for slot in SLOTS} | {
    "morningmeal": "breakfast", "brunch": "breakfast", "midmorningsnack": "morning_snack",
    "middaymeal": "lunch", "snack": "afternoon_snack", "afternoonsnack": "afternoon_snack",
    "supper": "dinner", "nightmeal": "dinner", "bedtimesnack": "evening_snack",
}
COLUMN_FIELDS = {
    "day": ("day", "weekday", "cycleday", "daynumber"),
    "slot": ("meal", "mealtime", "mealslot", "mealtype", "slot"),
    "food": ("food", "foods", "foodname", "fooditem", "ingredient", "item", "dish"),
    "title": ("mealtitle", "mealname"),
    "portion": ("portion", "serving", "servingsize", "amount", "quantity", "weight"),
    "grams": ("grams", "weightg", "weightgrams", "portiong", "portiongrams", "quantityg"),
    "fdc_id": ("fdcid", "usdaid", "fooddatacentralid"),
    "notes": ("notes", "mealnotes", "instructions"),
    "plan": ("plan", "planname", "plantitle", "dietplan"),
    "cadence": ("cadence", "repeatcycle", "cycle"),
    "focus": ("focus",),
}
FIELD_FOR_HEADER = {header: field for field, headers in COLUMN_FIELDS.items() for header in headers}
GRAM_WEIGHT = re.compile(r"(?P<weight>[0-9]+(?:\.[0-9]+)?)\s*(?P<unit>kilograms?|grams?|kg|g)\b", re.IGNORECASE)


class ImportProblem(ValueError):
    pass


class MealPlanPreview(BaseModel):
    draft: NutritionTemplateInput
    unmatched_foods: int
    warnings: list[str]


def text(value):
    return "" if value is None else str(value).strip()


def key(value):
    return "".join(character for character in text(value).casefold() if character.isalnum())


def source_text(content):
    if content.startswith((b"\xff\xfe", b"\xfe\xff")):
        return content.decode("utf-16")
    if b"\0" in content:
        raise ImportProblem("Choose a text file exported as CSV, TSV, or JSON.")
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return content.decode("cp1252")


def bounded(rows):
    for index, row in enumerate(rows, 1):
        if index > MAX_ROWS or len(row) > MAX_COLUMNS:
            raise ImportProblem(f"Use up to {MAX_ROWS} rows and {MAX_COLUMNS} columns per sheet.")
        yield index, row


def sheets(content, suffix):
    if suffix in {".csv", ".tsv"}:
        document = source_text(content)
        delimiter = "\t" if suffix == ".tsv" else ","
        if suffix == ".csv":
            try:
                delimiter = csv.Sniffer().sniff(document[:4096], delimiters=",;\t").delimiter
            except csv.Error:
                pass
        yield "File", list(bounded(csv.reader(StringIO(document), delimiter=delimiter, strict=True)))
        return
    if suffix == ".xls":
        workbook = xlrd.open_workbook(file_contents=content, on_demand=True)
        try:
            if workbook.nsheets > 12:
                raise ImportProblem("Use up to 12 sheets per workbook.")
            for index in range(workbook.nsheets):
                sheet = workbook.sheet_by_index(index)
                if sheet.ncols > MAX_COLUMNS:
                    raise ImportProblem(f"Use up to {MAX_COLUMNS} columns per sheet.")
                yield sheet.name, list(bounded(sheet.row_values(row) for row in range(sheet.nrows)))
        finally:
            workbook.release_resources()
        return
    with ZipFile(BytesIO(content)) as archive:
        items = archive.infolist()
        if any(item.flag_bits & 1 for item in items):
            raise ImportProblem("Choose an Excel file that opens without a password.")
        if len(items) > 400 or sum(item.file_size for item in items) > MAX_EXPANDED_BYTES:
            raise ImportProblem("This workbook expands beyond the supported size. Export the meal sheet as CSV.")
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True, keep_links=False)
    try:
        if len(workbook.worksheets) > 12:
            raise ImportProblem("Use up to 12 sheets per workbook.")
        for sheet in workbook.worksheets:
            if (sheet.max_column or 0) > MAX_COLUMNS:
                raise ImportProblem(f"Use up to {MAX_COLUMNS} columns per sheet.")
            yield sheet.title, list(bounded(sheet.iter_rows(max_col=MAX_COLUMNS, values_only=True)))
    finally:
        workbook.close()


def parse_day(value):
    name = text(value).casefold()
    for index, day in enumerate(DAY_NAMES, 1):
        if name in (day, day[:3]):
            return index
    match = re.fullmatch(r"(?:day\s*)?([0-9]{1,2})(?:\.0+)?", name)
    if not match or not 1 <= int(match[1]) <= 31:
        raise ImportProblem("Use a weekday name or day number from 1 to 31.")
    return int(match[1])


def slot_label(slot):
    return slot.replace("_", " ").capitalize()


def cell(row, column):
    return text(row[column]) if column is not None and column < len(row) else ""


def metadata_value(metadata, field, value):
    if not value:
        return
    if field == "cadence":
        value = value.casefold()
        if value not in CYCLE_DAYS:
            raise ImportProblem("Repeat cycle must be Daily, Weekly, or Monthly.")
    if metadata.get(field) not in (None, value):
        raise ImportProblem(f"The file contains different values for {field}. Import one plan at a time.")
    metadata[field] = value


def header_for(numbered):
    for index, (_, row) in enumerate(numbered[:20]):
        columns = {}
        slots = {}
        for position, value in enumerate(row):
            header = key(value)
            if header in FIELD_FOR_HEADER:
                columns[FIELD_FOR_HEADER[header]] = position
            if header in SLOT_NAMES:
                slots[SLOT_NAMES[header]] = position
        if "slot" in columns and ("food" in columns or "fdc_id" in columns):
            return index, columns, {}
        if "day" in columns and slots:
            return index, columns, slots
    return None


def tabular_meals(content, suffix, metadata, warnings):
    found = False
    for sheet_name, numbered in sheets(content, suffix):
        where = f"Sheet {sheet_name!r}" if suffix in {".xlsx", ".xls"} else "File"
        header = header_for(numbered)
        if header is None:
            if suffix in {".xlsx", ".xls"} and any(any(text(value) for value in row) for _, row in numbered):
                warnings.append(f"{where} was skipped because it has no recognized meal-plan columns.")
            continue
        found = True
        index, columns, slot_columns = header
        for _, row in numbered[:index]:
            field = FIELD_FOR_HEADER.get(key(cell(row, 0)))
            if field in ("plan", "cadence", "focus"):
                metadata_value(metadata, field, cell(row, 1))
        day = 1
        previous_slot = None
        for number, row in numbered[index+1:]:
            if not any(text(value) for value in row):
                continue
            location = f"{where}, row {number}"
            values = {field: cell(row, column) for field, column in columns.items()}
            try:
                for field in ("plan", "cadence", "focus"):
                    metadata_value(metadata, field, values.get(field))
                if values.get("day"):
                    new_day = parse_day(values["day"])
                    if new_day != day:
                        previous_slot = None
                    day = new_day
                if not slot_columns:
                    slot = SLOT_NAMES.get(key(values["slot"])) if values["slot"] else previous_slot
                    if not slot:
                        raise ImportProblem("Choose a meal time, such as Breakfast, Lunch, or Dinner.")
                    previous_slot = slot
                    names = split_foods(values.get("food", ""))
                    if len(names) > 1 and any(values.get(field) for field in ("portion", "grams", "fdc_id")):
                        raise ImportProblem("Use one row per food when supplying a weight, portion, or USDA ID column.")
                    foods = [{**values, "name": name} for name in names or [""]]
                    yield location, day, slot, values.get("title") or slot_label(slot), values.get("notes", ""), foods
                else:
                    for slot, column in slot_columns.items():
                        if foods := split_foods(cell(row, column)):
                            yield location, day, slot, slot_label(slot), values.get("notes", ""), [{"name": name} for name in foods]
            except ImportProblem as error:
                raise ImportProblem(f"{location}: {error}") from error
    if not found:
        raise ImportProblem("Use Meal and Food columns, or a Day column with meal columns such as Breakfast and Lunch.")


def split_foods(value):
    return [part.strip(" \t•") for part in re.split(r"[\r\n;]+", value) if part.strip(" \t•")]


def json_meals(content, metadata):
    document = json.loads(source_text(content))
    if not isinstance(document, dict) or not isinstance(document.get("meals"), list):
        raise ImportProblem("Use a JSON object with a meals list. Each meal needs a day, slot, and foods list.")
    for field in ("cadence", "focus", "notes"):
        metadata_value(metadata, field, text(document.get(field)))
    metadata_value(metadata, "plan", text(document.get("title")))
    for index, meal in enumerate(document["meals"], 1):
        if not isinstance(meal, dict) or not isinstance(meal.get("foods"), list):
            raise ImportProblem(f"Meal {index}: Provide a foods list.")
        slot = SLOT_NAMES.get(key(meal.get("slot")))
        if not slot:
            raise ImportProblem(f"Meal {index}: Use a slot such as breakfast, lunch, or dinner.")
        foods = [{"name": food} if isinstance(food, str) else food for food in meal["foods"]]
        if any(not isinstance(food, dict) for food in foods):
            raise ImportProblem(f"Meal {index}: Each food needs a name or USDA ID.")
        yield f"Meal {index}", parse_day(meal.get("day", 1)), slot, text(meal.get("title")) or slot_label(slot), text(meal.get("notes")), foods


@lru_cache(maxsize=1)
def food_names():
    names = {}
    for identifier, (name, _, _) in reference()[0].items():
        normalized = " ".join(re.findall(r"[^\W_]+", name.casefold()))
        names[normalized] = int(identifier) if normalized not in names else None
    return names


def parse_food(raw):
    name, portion = text(raw.get("name")), text(raw.get("portion"))
    grams, identifier = text(raw.get("grams")), text(raw.get("fdc_id"))
    if name and not portion:
        if "|" in name:
            name, portion = map(str.strip, name.split("|", 1))
        elif (match := GRAM_WEIGHT.match(name)) and name[match.end():match.end()+1].isspace():
            name, portion = name[match.end():].strip(), match[0]
        elif (match := re.search(r"\s+" + GRAM_WEIGHT.pattern + r"$", name, re.IGNORECASE)) and match.start():
            name, portion = name[:match.start()], match[0].strip()
    if grams:
        grams = f"{grams} g" if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", grams) else grams
        if not GRAM_WEIGHT.fullmatch(grams):
            raise ImportProblem("The Grams column needs a number in grams or an explicit g or kg weight.")
    if weight := GRAM_WEIGHT.fullmatch(grams or portion):
        grams = float(weight["weight"]) * (1000 if weight["unit"].lower().startswith("k") else 1)
        if not 0.1 <= grams <= 10000:
            raise ImportProblem("Use a portion between 0.1 and 10,000 g.")
        portion = "1 kg" if grams == 1000 else f"{grams:g} g"
    else:
        grams = None
    if identifier:
        if not re.fullmatch(r"[0-9]{1,11}(?:\.0+)?", identifier) or not (record := food_record(int(identifier.split(".", 1)[0]))):
            raise ImportProblem("The USDA food ID was not found in the food catalogue.")
        identifier = int(identifier.split(".", 1)[0])
        if name and key(name) not in key(record[0]):
            raise ImportProblem("The food name conflicts with the USDA ID. Correct the name or look up the ID again.")
        name = record[0]
    elif name and grams is not None:
        identifier = food_names().get(" ".join(re.findall(r"[^\W_]+", name.casefold())))
    if grams is not None and identifier:
        return Food(name=name, fdc_id=identifier, grams=grams)
    if not name:
        raise ImportProblem("Enter a food name or a USDA food ID.")
    return Food(name=name, portion=portion)


def preview_plan(content, filename, suffix):
    metadata, meals, warnings = {}, {}, []
    entries = json_meals(content, metadata) if suffix == ".json" else tabular_meals(content, suffix, metadata, warnings)
    for location, day, slot, title, notes, foods in entries:
        try:
            if not foods:
                raise ImportProblem("Add at least one food to the meal.")
            meal = meals.setdefault((day, slot), {"day": day, "slot": slot, "title": title, "notes": notes, "foods": []})
            if title != slot_label(slot) and meal["title"] != title and meal["title"] != slot_label(slot):
                raise ImportProblem("Use a single meal name for this day and meal time.")
            if title != slot_label(slot):
                meal["title"] = title
            if notes and notes not in meal["notes"].splitlines():
                meal["notes"] = "\n".join(filter(None, (meal["notes"], notes)))
            for raw in foods:
                meal["foods"].append(parse_food(raw))
            if len(meal["foods"]) > 16:
                raise ImportProblem("A meal can include up to 16 foods.")
        except (ImportProblem, ValidationError) as error:
            detail = error.errors()[0]["msg"] if isinstance(error, ValidationError) else str(error)
            raise ImportProblem(f"{location}: {detail}") from error
    if not meals:
        raise ImportProblem("The file does not contain any meals with foods.")
    last_day = max(day for day, _ in meals)
    cadence = metadata.get("cadence") or next(cycle for cycle, days in CYCLE_DAYS.items() if last_day <= days)
    draft = NutritionTemplateInput(
        title=metadata.get("plan", PurePath(filename).stem[:120]), cadence=cadence,
        focus=metadata.get("focus", ""), notes=metadata.get("notes", ""),
        meals=[meals[pair] for pair in sorted(meals, key=lambda pair: (pair[0], SLOTS.index(pair[1])))],
    )
    unmatched = sum(food.fdc_id is None for meal in draft.meals for food in meal.foods)
    if unmatched:
        warnings.append(f"{unmatched} food entries need a catalogue match or a weight in grams before their nutrients can be calculated.")
    return MealPlanPreview(draft=draft, unmatched_foods=unmatched, warnings=warnings)


@router.post("/import-preview")
async def import_preview(request: Request, actor: Current, filename: str = Query(min_length=1, max_length=180)) -> MealPlanPreview:
    staff(actor)
    suffix = PurePath(filename).suffix.casefold()
    if suffix not in FILE_TYPES:
        raise HTTPException(415, "Choose an Excel (.xlsx or .xls), CSV, TSV, or JSON file.")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "The meal plan file must be 2 MB or smaller.")
        body.extend(chunk)
    if not body:
        raise HTTPException(422, "Choose a file with meal plan data.")
    try:
        return await run_in_threadpool(preview_plan, bytes(body), filename, suffix)
    except ImportProblem as error:
        raise HTTPException(422, str(error)) from error
    except ValidationError as error:
        issue = error.errors()[0]
        field = ".".join(str(part) for part in issue["loc"]) or "Plan"
        raise HTTPException(422, f"{field}: {issue['msg']}") from error
    except (UnicodeError, csv.Error, json.JSONDecodeError, BadZipFile, InvalidFileException, ParseError,
            DefusedXmlException, xlrd.XLRDError, KeyError, OSError) as error:
        raise HTTPException(422, "The file could not be read. Check the format or export the meal sheet as CSV.") from error
