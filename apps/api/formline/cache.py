"""Cache presentation data after checking live tenant entitlements."""

import json

from redis.exceptions import RedisError


def public_catalogue_key(tenant: dict):
    return f"formline:public-catalogue:v5:{tenant['id']}:{tenant['version']}"


async def read_catalogue(redis, tenant):
    if redis is not None:
        try:
            value = await redis.get(public_catalogue_key(tenant))
            if value is not None:
                return json.loads(value)
        except (RedisError, ValueError):
            return None
    return None


async def cache_catalogue(redis, tenant, value):
    if redis is not None:
        try:
            await redis.set(public_catalogue_key(tenant), json.dumps(value), ex=30)
        except RedisError:
            return


async def invalidate_catalogue(redis, tenant):
    if redis is not None:
        try:
            await redis.delete(public_catalogue_key(tenant))
        except RedisError:
            return

