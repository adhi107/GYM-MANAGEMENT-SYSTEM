"""Dispatch tenant-scoped renewal reminders through Celery."""

import asyncio
from datetime import date, timedelta


from celery import Celery
from redis import Redis


from .config import settings
from .domain import entitlements, local_today, stamp
from .store import PLATFORM, Store

config = settings()

celery = Celery("formline", broker=config.redis_url or "redis://localhost:6379/0")
celery.conf.update(
    task_default_queue="notifications",
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    task_time_limit=90,
    task_soft_time_limit=75,
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    beat_schedule={"scan-memberships": {"task": "formline.scan_renewals", "schedule": 900}},
)


async def build_reminders(store, tenant_id):
    tenant = await store.get("tenants", PLATFORM, tenant_id)
    if not tenant or not {"memberships", "notifications"}.issubset(await entitlements(store, tenant)):
        return 0
    today = local_today(tenant)
    users = {row["member_id"]:row["id"] for row in await store.find("users", tenant_id) if row["member_id"]}
    template = await store.get("notification_templates", tenant_id, "renewal")
    total = 0
    for record in await store.find("memberships", tenant_id):
        user_id = users.get(record["member_id"])
        if not user_id:
            continue
        member = await store.get("members", tenant_id, record["member_id"])
        if not member or member["status"] not in {"active", "trial"}:
            continue
        for membership in record["records"]:
            ends = date.fromisoformat(membership["ends_on"])
            if membership.get("cancelled_on") or not today <= ends <= today + timedelta(days=7):
                continue
            await store.ensure("notifications", tenant_id, "renewal-" + membership["id"] + "-" + ends.isoformat(), {
                "user_id":user_id, "subject":(template or {}).get("subject", "Membership renewal"),
                "body":(template or {}).get("body", "Your membership is due for renewal soon."),
                "read":False, "channel":"in_app", "delivery":"delivered", "created_at":stamp(),
            })
            total += 1
    return total


async def tenant_ids():
    store = Store(config.database_url, config.database_name)
    try:
        return [row["id"] for row in await store.find("tenants", PLATFORM) if row["status"] in {"active","trial"}]
    finally:
        await store.close()


@celery.task(name="formline.scan_renewals", autoretry_for=(Exception,), retry_backoff=True, retry_kwargs={"max_retries":4})
def scan_renewals():
    with Redis.from_url(config.redis_url or "redis://localhost:6379/0") as redis:
        lock = redis.lock("formline:jobs:renewal-scan", timeout=850, blocking=False)
        if not lock.acquire():
            return 0
        try:
            ids = asyncio.run(tenant_ids())
            for tenant_id in ids:
                send_renewals.delay(tenant_id)
            return len(ids)
        except Exception:
            lock.release()
            raise


@celery.task(name="formline.send_renewals", autoretry_for=(Exception,), retry_backoff=True, retry_kwargs={"max_retries":5})
def send_renewals(tenant_id):
    async def work():
        store = Store(config.database_url, config.database_name)
        try:
            return await build_reminders(store, tenant_id)
        finally:
            await store.close()

    return asyncio.run(work())

