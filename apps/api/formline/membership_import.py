"""Turn a membership flyer or price list into plans for review."""

import csv
import json
import re
from contextlib import closing
from decimal import Decimal
from functools import lru_cache
from io import BytesIO
from pathlib import PurePath
from threading import Lock
from zipfile import BadZipFile, ZipFile
from xml.etree.ElementTree import ParseError

import pypdfium2 as pdfium
import xlrd
from defusedxml.common import DefusedXmlException
from defusedxml.ElementTree import fromstring
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from openpyxl.utils.exceptions import InvalidFileException
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from .auth import Current
from .domain import GymPlan, Identifier, Input, deny, missing, stamp
from .meal_import import ImportProblem, key, sheets, source_text, text
from .operations import create_membership_plan
from .store import PLATFORM, Conflict

router = APIRouter(tags=["Membership imports"])
MAX_BYTES = 2 * 1024 * 1024
MAX_PLANS = 30
IMAGE_FORMATS = ("PNG", "JPEG", "WEBP")
TABLE_TYPES = {".csv", ".tsv", ".xlsx", ".xls"}
IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".webp"}
FILE_TYPES = TABLE_TYPES | IMAGE_TYPES | {".pdf", ".docx", ".json", ".txt"}
SCAN_LOCK = Lock()
DURATION = re.compile(r"\b(?:(\d{1,5})\s*[- ]?\s*(days?|weeks?|wks?|months?|mos?|years?|yrs?)\b|(monthly|quarterly|annual(?:ly)?|yearly|weekly|daily)\b)", re.I)
AMOUNT = r"\d[\d,]*(?:\.\d{1,2})?"
CURRENCIES = {"₹": "INR", "INR": "INR", "RS": "INR", "RS.": "INR", "€": "EUR", "£": "GBP"}
MONEY_PREFIX = r"(?:₹|€|£|\$|\b(?:INR|USD|EUR|GBP|CAD|AUD|AED|NZD|SGD|ZAR|JPY|Rs\.?))\s*"
PRICE = re.compile(rf"(?:(?P<currency>{MONEY_PREFIX}))?(?P<number>{AMOUNT})(?:\s*/-)?", re.I)
JOINING = re.compile(rf"\b(?:joining|enrolment|enrollment|registration)\s+fee\s*[:–-]?\s*((?:{MONEY_PREFIX})?{AMOUNT})", re.I)
SALE = re.compile(rf"\b(?:offer price|sale price|now)\s*[:–-]?\s*((?:{MONEY_PREFIX})?{AMOUNT})", re.I)
COLUMNS = {
    "name": ("name", "plan", "planname", "membership", "membershipplan", "membershipplans", "package", "packagename"),
    "duration": ("duration", "term", "validity"),
    "days": ("days", "durationdays"),
    "months": ("months", "durationmonths"),
    "price": ("price", "rate", "amount", "fee", "membershipprice", "membershipfee", "priceinr"),
    "sale": ("offerprice", "saleprice", "promoprice", "discountedprice"),
    "joining": ("joiningfee", "registrationfee", "enrollmentfee"),
    "description": ("description", "details"),
    "collection": ("family", "planfamily", "collection"),
    "offer": ("offer", "offertext", "promotion", "promotext", "specialoffer"),
    "highlights": ("highlights", "inclusions", "whatsincluded", "benefits"),
}
HEADERS = {alias: field for field, aliases in COLUMNS.items() for alias in aliases}


class ImportedPlanDraft(BaseModel):
    name: str = ""
    duration_days: int | None = None
    duration_months: int | None = None
    price_minor: int | None = None
    joining_fee_minor: int | None = 0
    description: str = ""
    collection: str = ""
    offer: str = ""
    highlights: list[str] = Field(default_factory=list)
    source: str = ""


class MembershipImportPreview(BaseModel):
    plans: list[ImportedPlanDraft]
    warnings: list[str]
    source_text: str = ""


class MembershipImportPublish(Input):
    request_id: Identifier = Field(max_length=48)
    plans: list[GymPlan] = Field(min_length=1, max_length=MAX_PLANS)


def term(value):
    if not (match := DURATION.search(value)):
        return None, None
    number, unit, recurring = match.groups()
    if recurring:
        return {"daily": (1, None), "weekly": (7, None), "monthly": (None, 1),
                "quarterly": (None, 3), "annual": (None, 12), "annually": (None, 12),
                "yearly": (None, 12)}[recurring.lower()]
    qty = int(number)
    unit = unit.lower()
    if unit.startswith(("m", "y")):
        months = qty * (12 if unit.startswith("y") else 1)
        return (None, months) if 1 <= months <= 120 else (None, None)
    days = qty * (7 if unit.startswith("w") else 1)
    return (days, None) if 1 <= days <= 36525 else (None, None)


def amount(value, currency):
    value = text(value).replace("\u00a0", " ")
    if value.casefold() in {"free", "waived", "no fee"}:
        return 0
    match = PRICE.fullmatch(value)
    if not match:
        return None
    explicit = (match["currency"] or "").strip().upper()
    if explicit == "$" and currency not in {"USD", "CAD", "AUD", "NZD", "SGD", "HKD"}:
        return None
    if explicit and explicit != "$" and CURRENCIES.get(explicit, explicit) != currency:
        return None
    number = match["number"]
    if "," in number and not re.fullmatch(r"(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?", number):
        return None
    minor = int(Decimal(number.replace(",", "")) * 100)
    return minor if minor <= 1_000_000_000_000 else None


def structured_draft(values, currency, source):
    name = text(values.get("name"))[:120]
    days, months = term(text(values.get("duration")) or name)
    for field, limit in (("days", 36525), ("months", 120)):
        if raw := text(values.get(field)):
            normalized = raw.removesuffix(".0")
            quantity = int(normalized) if normalized.isascii() and normalized.isdecimal() and len(normalized) <= 5 else 0
            days, months = ((quantity, None) if field == "days" else (None, quantity)) if 1 <= quantity <= limit else (None, None)
    sale = text(values.get("sale"))
    price = amount(sale or values.get("price"), currency)
    joining = text(values.get("joining"))
    offer = text(values.get("offer"))
    if sale and not offer:
        regular = amount(values.get("price"), currency)
        offer = f"Offer price. Regular price {text(values['price'])}." if regular is not None and price is not None and regular > price else "Offer price"
    highlights = values.get("highlights")
    if not isinstance(highlights, list):
        highlights = re.split(r"[;\n|]+", text(highlights))
    return ImportedPlanDraft(name=name, duration_days=days, duration_months=months, price_minor=price,
                             joining_fee_minor=amount(joining, currency) if joining else 0,
                             description=text(values.get("description"))[:400], collection=text(values.get("collection"))[:120],
                             offer=offer[:160], highlights=[text(item)[:120] for item in highlights if text(item)][:6], source=source[:240])


def from_table(rows, currency):
    for index, row in enumerate(rows[:20]):
        columns = {HEADERS[key(value)]: position for position, value in enumerate(row) if key(value) in HEADERS}
        durations = {position: text(value) for position, value in enumerate(row)
                     if DURATION.fullmatch(text(value))}
        if "name" not in columns and durations and min(durations) > 0 and not text(row[0]):
            columns["name"] = 0
        if "name" in columns and (columns.keys() & {"price", "sale"} or durations):
            break
    else:
        return []
    drafts = []
    for row in rows[index+1:]:
        values = {field: row[position] for field, position in columns.items() if position < len(row)}
        if not text(values.get("name")) and not text(values.get("price")) and not text(values.get("sale")):
            continue
        source = " | ".join(text(value) for value in row if text(value))[:240]
        if durations and not columns.keys() & {"price", "sale"}:
            for position, duration in durations.items():
                if position < len(row) and text(row[position]):
                    family = text(values.get("name"))
                    drafts.append(structured_draft({**values, "name": f"{family} · {duration}", "collection": family,
                                                   "duration": duration, "price": row[position]}, currency, source))
        else:
            drafts.append(structured_draft(values, currency, source))
        if len(drafts) > MAX_PLANS:
            raise ImportProblem(f"Import up to {MAX_PLANS} plans at a time.")
    return drafts


def flyer_drafts(document, currency):
    drafts = []
    family = ""
    for raw in document.splitlines():
        line = " ".join(raw.split())
        if not line:
            continue
        match = DURATION.search(line)
        if not match:
            if 2 <= len(line) <= 80 and not re.search(r"\d|[:@₹$€£]|\b(?:contact|offer|price|plans|whatsapp|terms apply)\b", line, re.I):
                family = line
            continue
        before = line[:match.start()].strip(" :-–|·")
        after = line[match.end():].strip(" :-–|·=")
        joining = JOINING.search(after)
        price_text = JOINING.sub("", after)
        sale = SALE.search(price_text)
        marked = re.findall(rf"{MONEY_PREFIX}{AMOUNT}(?:\s*/-)?", price_text, re.I)
        trailing = re.match(rf"^({AMOUNT})(?:\s*/-)?(?:\s|$)", price_text)
        candidates = marked or ([trailing[1]] if trailing else [])
        price = sale[1] if sale else candidates[0] if len(candidates) == 1 else ""
        name = before or family
        if not name and not price and not candidates:
            continue
        values = {"name": f"{name} · {match[0]}" if name else "", "collection": name,
                  "duration": match[0], "price": price, "joining": joining[1] if joining else ""}
        if notes := re.search(r"\b(?:offer|bonus|includes|free|no joining fee)\b.*", price_text, re.I):
            values["offer"] = notes[0]
        drafts.append(structured_draft(values, currency, raw))
        if len(drafts) > MAX_PLANS:
            raise ImportProblem(f"Import up to {MAX_PLANS} plans at a time.")
    return drafts


@lru_cache(maxsize=1)
def ocr_engine():
    from rapidocr import RapidOCR
    return RapidOCR(params={"EngineConfig.onnxruntime.intra_op_num_threads": 2,
                           "EngineConfig.onnxruntime.inter_op_num_threads": 1})


def read_image(image):
    image.thumbnail((1900, 1900))
    buffer = BytesIO()
    image.convert("RGB").save(buffer, format="PNG")
    result = ocr_engine()(buffer.getvalue())
    if result.boxes is None or result.txts is None:
        return ""
    boxes = sorted((float(box[:, 1].mean()), float(box[:, 0].min()),
                    float(box[:, 1].max() - box[:, 1].min()), value)
                   for box, value in zip(result.boxes, result.txts, strict=True))
    lines = []
    for y, x, height, value in boxes:
        if not lines or abs(lines[-1][0] - y) > max(4, height * 0.5):
            lines.append((y, []))
        lines[-1][1].append((x, value))
    return "\n".join("  ".join(value for _, value in sorted(line)) for _, line in lines)


def visual_text(content, suffix):
    # PDFium and the shared OCR engine are used by one import at a time.
    if not SCAN_LOCK.acquire(blocking=False):
        raise HTTPException(429, "A flyer is already being read. Try again in a moment.")
    try:
        if suffix in IMAGE_TYPES:
            with Image.open(BytesIO(content), formats=IMAGE_FORMATS) as image:
                if image.width * image.height > 16_000_000 or getattr(image, "n_frames", 1) != 1:
                    raise ImportProblem("Use a single image under 16 megapixels.")
                return read_image(ImageOps.exif_transpose(image)), True
        with pdfium.PdfDocument(content) as pdf:
            if not 1 <= len(pdf) <= 4:
                raise ImportProblem("Use a PDF with up to four pages.")
            pages = []
            scanned = False
            for index in range(len(pdf)):
                with closing(pdf[index]) as page, closing(page.get_textpage()) as text_page:
                    extracted = text_page.get_text_bounded()
                    if not DURATION.search(extracted):
                        width, height = page.get_size()
                        if min(width, height) <= 0:
                            raise ImportProblem("A PDF page has invalid dimensions.")
                        with closing(page.render(scale=min(3, 1900 / max(width, height)))) as bitmap:
                            recognized = read_image(bitmap.to_pil())
                        scanned = True
                        extracted = recognized or extracted
                    pages.append(extracted)
            return "\n".join(pages), scanned
    finally:
        SCAN_LOCK.release()


WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def word_rows(content):
    with ZipFile(BytesIO(content)) as archive:
        entry = archive.getinfo("word/document.xml")
        if entry.file_size > MAX_BYTES or entry.flag_bits & 1:
            raise ImportProblem("Use a smaller Word document without a password.")
        body = fromstring(archive.read(entry)).find(WORD_NS + "body")
    if body is None:
        raise ImportProblem("The Word document has no readable content.")

    def words(node):
        return "".join(fragment.text or "" for fragment in node.iter(WORD_NS + "t"))

    rows = [[words(cell) for cell in row.findall(WORD_NS + "tc")] for row in body.iter(WORD_NS + "tr")]
    paragraphs = [words(node) for node in body.findall(WORD_NS + "p")]
    return rows, "\n".join(paragraphs + ["  ".join(row) for row in rows])


def preview(content, suffix, currency):
    document = ""
    scanned = False
    plans = []
    if suffix in TABLE_TYPES:
        for _, rows in sheets(content, suffix):
            plans.extend(from_table([row for _, row in rows], currency))
    elif suffix == ".json":
        data = json.loads(source_text(content))
        rows = data.get("plans") if isinstance(data, dict) else data
        if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
            raise ImportProblem("Use a JSON list of plan objects or an object with a plans list.")
        if len(rows) > MAX_PLANS:
            raise ImportProblem(f"Import up to {MAX_PLANS} plans at a time.")
        plans = [structured_draft({HEADERS[key(header)]: value for header, value in row.items() if key(header) in HEADERS},
                                  currency, f"JSON plan {index}") for index, row in enumerate(rows, 1)]
    else:
        if suffix == ".docx":
            rows, document = word_rows(content)
            plans = from_table(rows, currency)
        elif suffix == ".txt":
            document = source_text(content)
        else:
            document, scanned = visual_text(content, suffix)
        document = document[:20000]
        if not plans:
            plans = from_table([re.split(r"\t+| {2,}|\s*\|\s*", line.strip()) for line in document.splitlines()], currency)
        if not plans:
            plans = flyer_drafts(document, currency)
    if len(plans) > MAX_PLANS:
        raise ImportProblem(f"Import up to {MAX_PLANS} plans at a time.")
    warnings = []
    if scanned:
        warnings.append("Check the scanned text against the flyer, especially prices, durations, and offer terms.")
    if not plans:
        warnings.append("No plans could be identified. Add your plans in the editor or try a clearer file or the CSV example.")
    elif any(not plan.name or not (plan.duration_days or plan.duration_months) or
             plan.price_minor is None or plan.joining_fee_minor is None for plan in plans):
        warnings.append(f"Some entries need a plan name, duration, or price confirmed in {currency}. Blank prices were left for review.")
    return MembershipImportPreview(plans=plans, warnings=warnings, source_text=document)


async def read_preview(request, filename, currency):
    suffix = PurePath(filename).suffix.casefold()
    if suffix not in FILE_TYPES:
        raise HTTPException(415, "Choose a PDF, PNG, JPEG, WebP, Word, Excel, CSV, TSV, JSON, or text file.")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "The file must be 2 MB or smaller.")
        body.extend(chunk)
    if not body:
        raise HTTPException(422, "Choose a file with membership plans.")
    try:
        return await run_in_threadpool(preview, bytes(body), suffix, currency)
    except ImportProblem as error:
        raise HTTPException(422, str(error)) from error
    except (UnicodeError, csv.Error, json.JSONDecodeError, BadZipFile, InvalidFileException, KeyError,
            OSError, ValueError, ParseError, DefusedXmlException, xlrd.XLRDError, pdfium.PdfiumError,
            Image.DecompressionBombError) as error:
        raise HTTPException(422, "The file could not be read. Check its format or try the CSV example.") from error


def plan_key(plan):
    return (str(plan["name"]).strip().casefold(), plan.get("duration_months"), plan["duration_days"] if not plan.get("duration_months") else None)


async def publish(request, actor, tenant, payload):
    slug = tenant["id"]
    import_id = "plan-import-" + payload.request_id
    plans = [plan.model_dump() for plan in payload.plans]
    batch = await actor.store.get("tenant_settings", slug, import_id)
    if batch is None:
        keys = [plan_key(plan) for plan in plans]
        if len(set(keys)) != len(keys):
            raise Conflict("This import includes duplicate plans. Remove a duplicate before publishing.")
        existing = {plan_key(row) for row in await actor.store.find("membership_plans", slug)}
        duplicates = [plan["name"] for plan, key in zip(plans, keys, strict=True) if key in existing]
        if duplicates:
            raise Conflict(f"A plan with that name and duration already exists ({duplicates[0]}). Edit it in Plans & pricing or remove it from this import.")
        batch = await actor.store.ensure("tenant_settings", slug, import_id, {"plans": plans, "created_at": stamp()})
    if batch["plans"] != plans:
        raise Conflict("This import was already submitted with different plans. Start a new import for additional plans.")
    audit_details = {"actor_workspace": PLATFORM} if actor.tenant_id == PLATFORM else {}
    for index, plan in enumerate(payload.plans):
        plan_id = f"{import_id}-{index}"
        if await actor.store.get("membership_plans", slug, plan_id):
            continue
        try:
            await create_membership_plan(actor, tenant, plan, request, plan_id=plan_id, **audit_details)
        except Conflict:
            if not await actor.store.get("membership_plans", slug, plan_id):
                raise
    return {"published": len(plans)}


def gym_target(actor):
    actor.require("memberships")
    if actor.user["role"] != "owner":
        deny()
    return actor.tenant


async def platform_target(actor, tenant_id):
    actor.require("platform")
    tenant = await actor.store.get("tenants", PLATFORM, tenant_id)
    if tenant is None or tenant["status"] == "provisioning":
        missing("Gym workspace is unavailable")
    return tenant


@router.post("/membership-plans/import-preview")
async def gym_preview(request: Request, actor: Current, filename: str = Query(min_length=1, max_length=180)) -> MembershipImportPreview:
    return await read_preview(request, filename, gym_target(actor)["currency"])


@router.post("/membership-plans/import-publish", status_code=201)
async def gym_publish(request: Request, actor: Current, payload: MembershipImportPublish):
    return await publish(request, actor, gym_target(actor), payload)


@router.post("/platform/tenants/{tenant_id}/membership-plans/import-preview")
async def platform_preview(tenant_id: Identifier, request: Request, actor: Current,
                           filename: str = Query(min_length=1, max_length=180)) -> MembershipImportPreview:
    tenant = await platform_target(actor, tenant_id)
    return await read_preview(request, filename, tenant["currency"])


@router.post("/platform/tenants/{tenant_id}/membership-plans/import-publish", status_code=201)
async def platform_publish(tenant_id: Identifier, request: Request, actor: Current, payload: MembershipImportPublish):
    return await publish(request, actor, await platform_target(actor, tenant_id), payload)
