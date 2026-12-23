"""Storage for tenant-scoped documents with compare-and-swap mutations."""

import asyncio
import json
import sqlite3
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

from pymongo import ASCENDING, AsyncMongoClient
from pymongo.errors import CollectionInvalid, DuplicateKeyError


Doc = dict[str, Any]
PLATFORM = "_platform"
SCOPED_COLLECTIONS = (
    "tenants", "branches", "users", "identities", "roles", "permissions", "platform_plans",
    "tenant_subscriptions", "feature_entitlements", "tenant_feature_overrides", "members",
    "membership_plans", "memberships", "membership_events", "attendance_sessions",
    "attendance_open", "body_measurements", "fitness_goals", "progress_photos", "exercises",
    "workout_plans", "workout_sessions", "workout_logs", "trainers", "trainer_sessions",
    "classes", "class_bookings", "payments", "payment_orders", "invoices", "refunds", "expenses",
    "payroll", "inventory_products", "stock_movements", "suppliers", "equipment",
    "maintenance_records", "lockers", "leads", "notifications", "notification_templates",
    "consent_records", "audit_logs", "refresh_sessions", "webhook_events", "background_jobs",
    "usage_metrics", "tenant_settings", "wellness_logs", "staff_shifts",
)


class Conflict(Exception):
    pass


class Store:
    def __init__(self, url: str, database: str):
        self.client = None
        self.sql = None
        if url.startswith("sqlite:///"):
            path = url.removeprefix("sqlite:///")
            if path != ":memory:":
                Path(path).resolve().parent.mkdir(parents=True, exist_ok=True)
            self.sql = sqlite3.connect(path, timeout=5)
            self.sql.execute("PRAGMA journal_mode=WAL")
            self.sql.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    collection TEXT, tenant TEXT, id TEXT, version INTEGER, payload TEXT,
                    PRIMARY KEY (collection, tenant, id)
                )
            """)
        else:
            self.client = AsyncMongoClient(url, serverSelectionTimeoutMS=5000, tz_aware=True)
            self.db = self.client[database]

    async def initialize(self):
        if self.client is None:
            return
        await self.db.command("ping")
        collections = set(await self.db.list_collection_names())
        for name in SCOPED_COLLECTIONS:
            if name not in collections:
                try:
                    await self.db.create_collection(name, validator={"$jsonSchema": {
                        "bsonType": "object", "required": ["tenant_id", "id", "version"],
                        "properties": {"tenant_id": {"bsonType": "string"}, "id": {"bsonType": "string"}}
                    }})
                except CollectionInvalid:
                    pass
            collection = self.db[name]
            await collection.create_index([("tenant_id", ASCENDING), ("id", ASCENDING)], unique=True)
            await collection.create_index([("tenant_id", ASCENDING), ("branch_id", ASCENDING), ("created_at", ASCENDING)])
        for name in ("memberships", "attendance_sessions", "body_measurements", "workout_sessions", "payments"):
            await self.db[name].create_index([("tenant_id", ASCENDING), ("member_id", ASCENDING), ("created_at", ASCENDING)])
        await self.db.refresh_sessions.create_index("purge_at", expireAfterSeconds=0)

    async def ready(self):
        if self.client is not None:
            await self.db.command("ping")
        else:
            self.sql.execute("SELECT 1")

    async def close(self):
        if self.client is not None:
            await self.client.close()
        else:
            self.sql.close()

    def _identity(self, tenant: str, key: str) -> Doc:
        if not tenant:
            raise ValueError("Tenant scope is required")
        return {"tenant_id": tenant, "id": key}

    async def get(self, name: str, tenant: str, key: str) -> Doc | None:
        scope = self._identity(tenant, key)
        if self.client is not None:
            return await self.db[name].find_one(scope, {"_id": 0, "purge_at": 0})
        item = self.sql.execute(
            "SELECT payload FROM documents WHERE collection=? AND tenant=? AND id=?", (name, tenant, key)
        ).fetchone()
        return json.loads(item[0]) if item else None

    async def find(self, name: str, tenant: str, **filters) -> list[Doc]:
        if not tenant or "tenant_id" in filters:
            raise ValueError("Tenant scope is required")
        if self.client is not None:
            return await self.db[name].find({"tenant_id": tenant, **filters}, {"_id": 0, "purge_at": 0}).to_list()
        items = self.sql.execute(
            "SELECT payload FROM documents WHERE collection=? AND tenant=?", (name, tenant)
        )
        return [record for (payload,) in items
                if all((record := json.loads(payload)).get(k) == v for k, v in filters.items())] if filters else [
                    json.loads(payload) for (payload,) in items
                ]

    async def add(self, name: str, tenant: str, values: Doc, key: str | None = None) -> Doc:
        scope = self._identity(tenant, key or uuid4().hex)
        record = {**values, **scope, "version": 1}
        purge_at = record.pop("purge_at", None)
        try:
            if self.client is not None:
                stored = {**record, **({"purge_at": purge_at} if purge_at else {})}
                await self.db[name].insert_one(stored)
            else:
                with self.sql:
                    self.sql.execute("INSERT INTO documents VALUES (?, ?, ?, ?, ?)",
                                     (name, tenant, record["id"], 1, json.dumps(record)))
        except (DuplicateKeyError, sqlite3.IntegrityError) as error:
            raise Conflict("Record already exists") from error
        return record

    async def ensure(self, name: str, tenant: str, key: str, values: Doc) -> Doc:
        try:
            return await self.add(name, tenant, values, key)
        except Conflict:
            return await self.get(name, tenant, key)

    async def change(self, name: str, tenant: str, key: str, apply: Callable[[Doc], Doc]) -> Doc | None:
        scope = self._identity(tenant, key)
        for _ in range(12):
            previous = await self.get(name, tenant, key)
            if previous is None:
                return None
            version = previous["version"]
            record = {**apply(previous), **scope, "version": version + 1}
            if self.client is not None:
                result = await self.db[name].update_one({**scope, "version": version}, {"$set": record})
                changed = result.modified_count
            else:
                with self.sql:
                    changed = self.sql.execute(
                        "UPDATE documents SET version=?, payload=? WHERE collection=? AND tenant=? AND id=? AND version=?",
                        (version + 1, json.dumps(record), name, tenant, key, version)
                    ).rowcount
            if changed:
                return record
            await asyncio.sleep(0)
        raise Conflict("The record changed concurrently. Please retry.")

