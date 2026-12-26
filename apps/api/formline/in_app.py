from datetime import timedelta
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from .domain import CUSTOMERS, now, parse_time, stamp


async def member_accounts(store, tenant_id, member_ids):
    return [row for row in await store.find("users", tenant_id)
            if row.get("member_id") in member_ids and row["role"] in CUSTOMERS]


async def notify(store, tenant_id, user_id, identifier, *, subject, body, link, **metadata):
    key = uuid5(NAMESPACE_URL, f"inbox/{tenant_id}/{user_id}/{identifier}").hex
    await store.ensure("notifications", tenant_id, key, {
        "user_id": user_id, "subject": subject, "body": body, "link": link, "read": False,
        "channel": "in_app", "delivery": "delivered", "created_at": stamp(), **metadata,
    })


async def class_notices(actor, row, member_ids, event):
    if not member_ids or "notifications" not in actor.features:
        return 0
    accounts = await member_accounts(actor.store, actor.tenant_id, set(member_ids))
    zone = ZoneInfo(actor.tenant["timezone"])
    starts = parse_time(row["starts_at"])
    when = starts.astimezone(zone).strftime("%d %b %Y at %H:%M")
    title = row["title"]
    subject = {"assigned": "Class reserved", "updated": "Class schedule updated",
               "cancelled": "Class cancelled", "booked": "Class booking confirmed"}[event]
    body = (f'{title} on {when}. {row["cancellation_reason"]}' if event == "cancelled"
            else f'{title} with {row["instructor"]} on {when}.')
    link = f'classes?class={row["id"]}&status=all'
    minutes = row.get("reminder_minutes", 0)
    scheduled_at = starts - timedelta(minutes=minutes)
    event_version = 0 if event == "assigned" else row["starts_at"] if event == "booked" else row["version"]
    for account in accounts:
        account_id = account["id"]
        await notify(actor.store, actor.tenant_id, account_id, f'class/{row["id"]}/{event_version}/{event}',
                     subject=subject, body=body, link=link)
        if minutes and event != "cancelled" and scheduled_at > now():
            reminder_key = f'class/{row["id"]}/{row["starts_at"]}/{minutes}/reminder'
            await notify(actor.store, actor.tenant_id, account_id, reminder_key, subject="Upcoming class", body=body,
                         link=link, deliver_at=scheduled_at.isoformat(), class_id=row["id"],
                         class_start=row["starts_at"], reminder_minutes=minutes, member_id=account["member_id"])
    return len({row["member_id"] for row in accounts})


async def available_notices(actor):
    rows = await actor.store.find("notifications", actor.tenant_id, user_id=actor.user["id"])
    classes = {}
    current = now()
    visible_rows = []
    for row in rows:
        if row.get("deliver_at") and parse_time(row["deliver_at"]) > current:
            continue
        if row.get("class_id"):
            key = row["class_id"]
            if key not in classes:
                classes[key] = await actor.store.get("classes", actor.tenant_id, key)
            scheduled = classes[key]
            if (not scheduled or scheduled.get("cancelled_at")
                    or scheduled["starts_at"] != row["class_start"]
                    or scheduled.get("reminder_minutes") != row["reminder_minutes"]
                    or row["member_id"] not in scheduled["booked"]):
                continue
        visible_rows.append(row)
    return sorted(visible_rows, key=lambda row: row.get("deliver_at") or row["created_at"], reverse=True)
