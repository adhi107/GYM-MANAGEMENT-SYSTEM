import csv
import hashlib
import hmac
import io
import json
from collections import Counter
from datetime import date, timedelta
from typing import Annotated
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import Field
from reportlab.pdfgen import canvas

from .auth import Actor, Current
from .domain import (ExpenseCorrection, ExpenseInput, Identifier, Input, PaymentInput, audit, entitlements,
                     local_today, missing, parse_time, stamp)
from .operations import assign_membership, branch_exists, csv_cell
from .store import PLATFORM, Conflict

router = APIRouter(tags=["Finances"])


async def immutable(store, collection, tenant, key, data):
    try:
        return await store.add(collection, tenant, {**data, "created_at": stamp()}, key)
    except Conflict:
        existing = await store.get(collection, tenant, key)
        if not existing or any(existing.get(field, "") != value for field, value in data.items()):
            raise Conflict("This idempotency key was used with different details")
        return existing


async def payment_rows(actor, member_id=None, *, include_archived=False):
    actor.require("finance")
    if member_id is not None:
        await actor.member(member_id, include_archived=include_archived)
    filters = {"member_id": member_id} if member_id is not None else {}
    rows = await actor.store.find("payments", actor.tenant_id, **filters)
    return sorted([x for x in rows if actor.visible(x)], key=lambda x: x["created_at"], reverse=True)


@router.get("/finance/payments")
async def payments(actor: Current, member_id: Identifier | None = None, starts_on: date | None = None,
                   ends_on: date | None = None, branch: Identifier | None = None, method: str | None = None,
                   q: Annotated[str, Query(max_length=100)] = ""):
    rows = await payment_rows(actor, member_id)
    if branch:
        await branch_exists(actor, branch)
    zone = ZoneInfo(actor.tenant["timezone"])
    query = q.strip().casefold()
    return [row for row in rows if (not branch or row["branch_id"] == branch)
            and (not method or row["method"] == method)
            and (not query or query in " ".join(row.get(field) or "" for field in ("member_name", "description", "reference")).casefold())
            and within(parse_time(row["created_at"]).astimezone(zone).date(), starts_on, ends_on)]


def within(day, starts_on, ends_on):
    return (starts_on is None or day >= starts_on) and (ends_on is None or day <= ends_on)


@router.get("/finance/payments/page")
async def payments_page(actor: Current, member_id: Identifier | None = None, starts_on: date | None = None,
                        ends_on: date | None = None, branch: Identifier | None = None, method: str | None = None,
                        q: Annotated[str, Query(max_length=100)] = "", offset: int = Query(0, ge=0),
                        limit: int = Query(10, ge=1, le=100)):
    rows = await payments(actor, member_id, starts_on, ends_on, branch, method, q)
    return {"items": rows[offset:offset + limit], "total": len(rows)}


@router.get("/finance/payments/export")
async def payments_export(actor: Current, member_id: Identifier | None = None, starts_on: date | None = None,
                          ends_on: date | None = None, branch: Identifier | None = None, method: str | None = None,
                          q: Annotated[str, Query(max_length=100)] = ""):
    actor.require("exports")
    rows = await payments(actor, member_id, starts_on, ends_on, branch, method, q)
    output = io.StringIO()
    headers = ("created_at", "member_name", "branch_id", "description", "method", "reference", "amount", "currency")
    writer = csv.writer(output)
    writer.writerow(headers)
    for row in rows:
        minor = row["amount_minor"]
        values = {**row, "amount": f"{minor // 100}.{minor % 100:02d}"}
        writer.writerow([csv_cell(values.get(key)) for key in headers])
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="payments.csv"'})


@router.post("/finance/payments", status_code=201)
async def record_payment(payload: PaymentInput, actor: Current):
    actor.require("finance")
    member = await actor.member(payload.member_id)
    data = {**payload.model_dump(exclude={"idempotency_key"}), "member_name": member["name"],
            "branch_id": member["branch_id"], "currency": actor.tenant["currency"], "source": "manual"}
    return await immutable(actor.store, "payments", actor.tenant_id, "manual-" + payload.idempotency_key, data)


@router.get("/finance/expenses")
async def expenses(actor: Current, starts_on: date | None = None, ends_on: date | None = None,
                   branch: Identifier | None = None, category: str | None = None,
                   q: Annotated[str, Query(max_length=100)] = ""):
    actor.require("finance")
    if branch:
        await branch_exists(actor, branch)
    rows = await actor.store.find("expenses", actor.tenant_id)
    query = q.strip().casefold()
    return sorted([row for row in rows if actor.visible(row) and (not branch or row["branch_id"] == branch)
                   and (not category or row["category"].casefold() == category.casefold())
                   and (not query or query in " ".join(row.get(field) or "" for field in
                                                      ("description", "category", "vendor", "reference")).casefold())
                   and within(date.fromisoformat(row["incurred_on"]), starts_on, ends_on)],
                  key=lambda row: (row["incurred_on"], row["created_at"]), reverse=True)


@router.get("/finance/expenses/export")
async def expenses_export(actor: Current, starts_on: date | None = None, ends_on: date | None = None,
                          branch: Identifier | None = None, category: str | None = None,
                          q: Annotated[str, Query(max_length=100)] = ""):
    actor.require("exports")
    rows = await expenses(actor, starts_on, ends_on, branch, category, q)
    output = io.StringIO()
    headers = ["incurred_on", "branch_id", "category", "description", "vendor", "reference", "amount", "currency", "notes"]
    writer = csv.writer(output)
    writer.writerow(headers)
    for row in rows:
        minor = row["amount_minor"]
        values = {**row, "amount": f"{minor // 100}.{minor % 100:02d}", "currency": actor.tenant["currency"]}
        writer.writerow([csv_cell(values.get(key)) for key in headers])
    return StreamingResponse(iter([output.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": 'attachment; filename="expenses.csv"'})


@router.get("/finance/expenses/page")
async def expenses_page(actor: Current, starts_on: date | None = None, ends_on: date | None = None,
                        branch: Identifier | None = None, category: str | None = None,
                        q: Annotated[str, Query(max_length=100)] = "", offset: int = Query(0, ge=0),
                        limit: int = Query(10, ge=1, le=100)):
    rows = await expenses(actor, starts_on, ends_on, branch, category, q)
    return {"items": rows[offset:offset + limit], "total": len(rows)}


@router.post("/finance/expenses", status_code=201)
async def record_expense(payload: ExpenseInput, actor: Current):
    actor.require("finance")
    await branch_exists(actor, payload.branch_id)
    data = {**payload.model_dump(mode="json", exclude={"idempotency_key"}),
            "incurred_on": (payload.incurred_on or local_today(actor.tenant)).isoformat()}
    return await immutable(actor.store, "expenses", actor.tenant_id, payload.idempotency_key, data)


@router.patch("/finance/expenses/{key}")
async def correct_expense(key: Identifier, payload: ExpenseCorrection, actor: Current):
    actor.require("finance")
    changes = payload.model_dump(mode="json", exclude={"version", "reason"})

    def apply(old):
        actor.branch(old["branch_id"])
        if old["version"] != payload.version:
            raise Conflict("Expense changed. Refresh it before applying a correction.")
        history = {"before": {field: old.get(field) for field in changes}, "reason": payload.reason,
                   "changed_at": stamp(), "changed_by": actor.user["id"]}
        return {**old, **changes, "corrections": [*old.get("corrections", []), history]}

    updated = await actor.store.change("expenses", actor.tenant_id, key, apply)
    if not updated:
        missing()
    await audit(actor.store, actor.tenant_id, actor.user["id"], "expense.corrected", key, reason=payload.reason)
    return updated


@router.get("/finance/report")
async def finance_report(actor: Current, starts_on: date | None = None, ends_on: date | None = None,
                         branch: Identifier | None = None):
    actor.require("finance")
    until = ends_on or local_today(actor.tenant)
    first = starts_on or until.replace(day=1)
    if first > until:
        raise HTTPException(422, "Start date is after the end date")
    ledger = await payments(actor, starts_on=first, ends_on=until, branch=branch)
    costs = await expenses(actor, first, until, branch)
    methods, categories = Counter(), Counter()
    incoming, outgoing = Counter(), Counter()
    zone = ZoneInfo(actor.tenant["timezone"])
    monthly = (until - first).days >= 93
    for row in ledger:
        key = parse_time(row["created_at"]).astimezone(zone).date().isoformat()
        incoming[key[:7] if monthly else key] += row["amount_minor"]
        methods[row["method"]] += row["amount_minor"]
    labels = {}
    for row in costs:
        key = row["incurred_on"]
        outgoing[key[:7] if monthly else key] += row["amount_minor"]
        normalized = row["category"].casefold()
        labels.setdefault(normalized, row["category"])
        categories[normalized] += row["amount_minor"]
    collections, spent = incoming.total(), outgoing.total()
    # Fill small date ranges so zero-activity days are visible on the chart.
    periods = sorted(incoming.keys() | outgoing.keys()) if monthly else [
        (first + timedelta(days=offset)).isoformat() for offset in range((until - first).days + 1)]
    trend = [{"period": key, "collected_minor": incoming[key], "expenses_minor": outgoing[key]} for key in periods]
    return {"starts_on": first, "ends_on": until, "currency": actor.tenant["currency"],
            "collected_minor": collections, "expenses_minor": spent, "cash_surplus_minor": collections - spent,
            "by_method": methods, "payments": len(ledger), "expense_count": len(costs),
            "by_category": [{"category": labels[key], "amount_minor": amount} for key, amount in categories.most_common()],
            "trend": trend}


@router.get("/finance/payments/{key}/invoice")
async def invoice(key: str, actor: Current):
    actor.require("finance")
    payment = await actor.store.get("payments", actor.tenant_id, key)
    if not payment or not actor.visible(payment):
        missing()
    data = await actor.store.ensure("invoices", actor.tenant_id, key, {
        "number": "INV-" + uuid4().hex.upper(), "branch_id": payment["branch_id"],
        "payment_id": key, "created_at": stamp(), "seller": actor.tenant["name"],
    })
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer)
    pdf.setTitle(data["number"])
    pdf.setFont("Helvetica-Bold", 24)
    pdf.drawString(50, 770, "Payment receipt")
    pdf.setFont("Helvetica", 12)
    lines = [data["seller"], data["number"], payment["created_at"][:10],
             payment["member_name"], payment["description"], payment["currency"] + " " +
             f'{payment["amount_minor"] // 100}.{payment["amount_minor"] % 100:02d}']
    for index, line in enumerate(lines):
        pdf.drawString(50, 735 - index * 23, line)
    pdf.save()
    buffer.seek(0)
    return StreamingResponse(buffer, media_type="application/pdf",
                             headers={"Content-Disposition": 'attachment; filename="' + data["number"] + '.pdf"'})


class Checkout(Input):
    member_id: Identifier | None = None
    plan_id: Identifier
    quote_minor: int | None = Field(default=None, ge=0, le=2_000_000_000_000, strict=True)


def signature(secret: str, body: bytes):
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


@router.post("/payments/orders", status_code=201)
async def create_order(payload: Checkout, request: Request, actor: Current):
    actor.require("memberships")
    if "payments" not in actor.features:
        raise HTTPException(403, "Online payments are disabled")
    config = request.app.state.config
    provider = config.payment_provider
    if not provider:
        raise HTTPException(503, "Online payments have not been configured")
    member = await actor.member(payload.member_id)
    plan = await actor.store.get("membership_plans", actor.tenant_id, payload.plan_id)
    if not plan or plan.get("retired"):
        missing("Membership plan is unavailable")
    amount = plan["price_minor"] + plan.get("joining_fee_minor", 0)
    if payload.quote_minor is not None and payload.quote_minor != amount:
        raise Conflict("This plan’s price changed. Review the latest total and try again.")
    currency = actor.tenant["currency"]
    if amount < 100 or currency != "INR":
        raise HTTPException(422, "Checkout currently supports INR memberships priced at ₹1 or more")
    receipt = uuid4().hex
    if provider == "razorpay":
        async with httpx.AsyncClient(timeout=10) as client:
            try:
                response = await client.post("https://api.razorpay.com/v1/orders", json={
                    "amount": amount, "currency": currency, "receipt": receipt,
                }, auth=(config.razorpay_key_id, config.razorpay_key_secret))
                response.raise_for_status()
                order_id = response.json()["id"]
            except (httpx.HTTPError, ValueError, KeyError) as error:
                raise HTTPException(502, "Payment provider could not create the order") from error
    else:
        order_id = "mock_" + receipt
    await actor.store.add("payment_orders", actor.tenant_id, {
        "member_id": member["id"], "branch_id": member["branch_id"], "amount_minor": amount,
        "currency": currency, "provider": provider, "plan": plan, "created_at": stamp(), "status": "pending",
    }, order_id)
    await actor.store.add("payment_orders", PLATFORM, {"workspace_id": actor.tenant_id, "created_at": stamp()}, order_id)
    return {"order_id": order_id, "amount_minor": amount, "currency": currency, "provider": provider,
            "public_key": config.razorpay_key_id if provider == "razorpay" else None}


async def capture(request, order_id, payment_id, amount, currency, provider):
    if not all(isinstance(value, str) and 0 < len(value) <= 100 for value in (order_id, payment_id, currency)):
        raise HTTPException(422, "Invalid payment details")
    store = request.app.state.store
    index = await store.get("payment_orders", PLATFORM, order_id)
    if not index:
        missing("Payment order is unavailable")
    workspace = index["workspace_id"]
    tenant = await store.get("tenants", PLATFORM, workspace)
    order = await store.get("payment_orders", workspace, order_id)
    if not tenant or not order or order["provider"] != provider or order["amount_minor"] != amount or order["currency"] != currency:
        raise HTTPException(422, "Payment details do not match the order")
    member = await store.get("members", workspace, order["member_id"])
    if not member:
        missing("Payment member is unavailable")
    values = {"member_id": member["id"], "member_name": member["name"], "branch_id": order["branch_id"],
              "amount_minor": amount, "currency": currency, "description": order["plan"]["name"], "method": "online",
              "reference": payment_id, "source": provider}
    # The order ID uniquely identifies the captured ledger entry across webhook retries.
    await immutable(store, "payments", workspace, order_id, values)
    if order["status"] == "fulfilled":
        return {"status": "fulfilled"}
    features = await entitlements(store, tenant)
    status = "review"
    if {"payments", "memberships"}.issubset(features) and member["status"] in {"active", "trial"}:
        service_actor = Actor(store, {"tenant_id": workspace}, tenant, set(), features, {})
        await assign_membership(service_actor, member, order["plan"], None, record_id=order_id)
        status = "fulfilled"
    await store.change("payment_orders", workspace, order_id,
                       lambda row: {**row, "status": "fulfilled" if row["status"] == "fulfilled" else status})
    return {"status": status}


@router.post("/payments/webhooks/razorpay")
async def webhook(request: Request):
    config = request.app.state.config
    if config.payment_provider != "razorpay":
        missing()
    body = await request.body()
    provided = request.headers.get("x-razorpay-signature", "")
    if not hmac.compare_digest(signature(config.razorpay_webhook_secret, body), provided):
        raise HTTPException(401, "Invalid webhook signature")
    try:
        event = json.loads(body)
        if event["event"] != "payment.captured":
            return {"status": "ignored"}
        data = event["payload"]["payment"]["entity"]
        if data["status"] != "captured":
            raise ValueError()
        fields = data["order_id"], data["id"], data["amount"], data["currency"]
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(422, "Invalid webhook event") from error
    return await capture(request, *fields, "razorpay")


@router.post("/payments/mock/{order_id}/capture")
async def mock_capture(order_id: str, request: Request, actor: Current):
    actor.require("memberships")
    if request.app.state.config.payment_provider != "mock" or "payments" not in actor.features:
        missing()
    order = await actor.store.get("payment_orders", actor.tenant_id, order_id)
    if not order:
        missing()
    await actor.member(order["member_id"])
    return await capture(request, order_id, "capture-" + order_id, order["amount_minor"], order["currency"], "mock")

