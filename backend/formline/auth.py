import hashlib
import hmac
from sqlite3 import IntegrityError
from dataclasses import dataclass
from datetime import timedelta
from secrets import token_urlsafe
from typing import Annotated
from uuid import uuid4
from urllib.parse import urlparse

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Body, Depends, Header, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from .domain import (ACTIVE_MEMBER, COACHES, CUSTOMERS, FEATURES, FULL_MEMBER_ACCESS, ROLE_PERMISSIONS,
                     Credentials, Password, deny, entitlements, missing, mobile_number, now, parse_time, stamp,
                     tenant_logo_url)
from .store import PLATFORM, Conflict, Doc, Store

router = APIRouter(prefix="/auth", tags=["Authentication"])
password_hasher = PasswordHasher()
COOKIE = "formline_refresh"
SETUP_PASSWORD = "12345"


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


async def check_password(encoded: str, password: str) -> bool:
    if encoded.startswith("$argon2"):
        try:
            return await run_in_threadpool(password_hasher.verify, encoded, password)
        except (InvalidHashError, VerificationError):
            return False
    return hmac.compare_digest(encoded, password)


async def create_user(store: Store, tenant: str, username: str, password: str, name: str,
                      role: str, member_id: str | None = None, branches: list[str] | None = None,
                      must_change: bool = False, *, key: str | None = None, demo: bool = False,
                      email: str | None = None, phone_setup: Doc | None = None) -> Doc:
    password_hash = await run_in_threadpool(password_hasher.hash, password)
    values = {
        "username": username.casefold(), "name": name, "role": role, "member_id": member_id,
        "branch_ids": branches or [], "password_hash": password_hash,
        "must_change_password": must_change, "demo": demo, "created_at": stamp(), "email": email,
        **(phone_setup or {}),
    }
    return await store.add("users", tenant, values, key=key or username.casefold())


def phone_setup(phone: str, tenant: str):
    code = token_urlsafe(24)
    expires_at = (now() + timedelta(days=1)).isoformat()
    values = {"username": phone, "login_phone": phone, "credential_revision": uuid4().hex,
              "login_setup": {"digest": digest(code), "expires_at": expires_at}, "must_change_password": True}
    return values, {"username": phone, "workspace": tenant, "code": code, "expires_at": expires_at}


async def create_phone_user(store: Store, tenant: str, phone: str, name: str, role: str, *,
                            member_id: str | None = None, branches: list[str] | None = None, email: str | None = None):
    values, instructions = phone_setup(phone, tenant)
    try:
        user = await create_user(store, tenant, phone, SETUP_PASSWORD, name, role, member_id=member_id, branches=branches,
                                 key=f"member-{member_id}" if member_id else uuid4().hex, email=email, phone_setup=values)
    except Conflict as error:
        raise Conflict("A sign-in account already uses this mobile number or member record") from error
    return user, instructions


async def reset_phone_user(store: Store, user: Doc, phone: str):
    if user["demo"]:
        deny("Demo sign-in details are managed by the demo configuration")
    values, instructions = phone_setup(phone, user["tenant_id"])
    encoded = await run_in_threadpool(password_hasher.hash, SETUP_PASSWORD)

    def apply(current):
        if current["version"] != user["version"]:
            raise Conflict("Sign-in details changed. Reload the account and try again.")
        updated = {key: value for key, value in current.items() if key != "password"}
        return {**updated, **values, "password_hash": encoded}

    try:
        updated = await store.change("users", user["tenant_id"], user["id"], apply)
    except (DuplicateKeyError, IntegrityError) as error:
        raise Conflict("A sign-in account already uses this mobile number") from error
    if not updated:
        missing("Sign-in account is unavailable")
    return instructions


@dataclass
class Actor:
    store: Store
    user: Doc
    tenant: Doc | None
    permissions: set[str]
    features: set[str]
    session: Doc

    @property
    def tenant_id(self):
        return self.user["tenant_id"]

    @property
    def customer(self):
        return self.user["role"] in CUSTOMERS

    @property
    def coach(self):
        return self.user["role"] in COACHES

    def require(self, permission: str, feature: str | None = None):
        if self.user["must_change_password"]:
            deny("Change your temporary password first")
        if permission not in self.permissions:
            deny()
        module = feature or (permission if permission in FEATURES else None)
        if module and module not in self.features:
            deny("This module is disabled for your gym")

    def branch(self, branch_id: str):
        branches = self.user["branch_ids"]
        if branches and branch_id not in branches:
            missing()

    def visible(self, row: Doc):
        branches = self.user["branch_ids"]
        return not branches or row.get("branch_id") in branches

    async def member(self, member_id: str | None = None, *, consent=False, include_archived=False) -> Doc:
        target = member_id or self.user.get("member_id")
        if not target:
            raise HTTPException(422, "A member is required")
        if self.customer and target != self.user["member_id"]:
            missing()
        record = await self.store.get("members", self.tenant_id, target)
        if not record or (record["status"] == "archived" and not (include_archived and not self.customer and not self.coach)):
            missing()
        self.branch(record["branch_id"])
        if self.coach and record.get("trainer_id") != self.user["id"]:
            missing()
        if consent and not self.customer and not record.get("progress_consent"):
            deny("The member has not granted progress data access")
        return record

    def public_member(self, member: Doc) -> Doc:
        member = {k: v for k, v in member.items() if k != "access_revision"}
        if self.customer or (member.get("progress_consent") and
                             (self.coach or self.user["role"] in FULL_MEMBER_ACCESS)):
            return member
        return {k: v for k, v in member.items() if k not in {"baseline_kg", "goal", "progress_consent"}}


async def context(store: Store, user: Doc, session: Doc) -> Actor:
    if session.get("credential_revision") != user.get("credential_revision"):
        raise HTTPException(401, "Session expired")
    organization = None
    available = set()
    if user["tenant_id"] != PLATFORM:
        organization = await store.get("tenants", PLATFORM, user["tenant_id"])
        if not organization or organization["status"] in {"suspended", "provisioning"}:
            deny("Workspace is unavailable")
        available = await entitlements(store, organization)
    if user["role"] in CUSTOMERS:
        revision = await member_access_revision(store, user)
        if session.get("member_access_revision") != revision:
            raise HTTPException(401, "Session expired")
    permissions = ROLE_PERMISSIONS.get(user["role"])
    if permissions is None:
        custom = await store.get("roles", user["tenant_id"], user["role"])
        permissions = set(custom["permissions"]) if custom else set()
    return Actor(store, user, organization, permissions, available, session)


async def member_access_revision(store: Store, user: Doc):
    member = await store.get("members", user["tenant_id"], user["member_id"]) if user.get("member_id") else None
    if not member or member["status"] not in ACTIVE_MEMBER:
        raise HTTPException(401, "Member access is disabled. Contact your gym.")
    return member.get("access_revision")


def profile(actor: Actor) -> Doc:
    public = {key: actor.user[key] for key in ("id", "username", "name", "role", "member_id",
                                               "tenant_id", "branch_ids", "must_change_password")}
    tenant = actor.tenant
    return {
        "user": public, "tenant": {**{k: tenant[k] for k in ("id", "name", "slug", "timezone", "currency", "accent")},
                                   "logo_url": tenant_logo_url(tenant)} if tenant else None,
        "permissions": sorted(actor.permissions), "features": sorted(actor.features),
    }


def sign(request: Request, claims: dict, purpose: str, seconds: int):
    return jwt.encode({**claims, "exp": now() + timedelta(seconds=seconds), "iat": now(),
                       "iss": "formline", "aud": purpose}, request.app.state.secret, algorithm="HS256")


def verify(request: Request, token: str, purpose: str):
    return jwt.decode(token, request.app.state.secret, algorithms=["HS256"], audience=purpose,
                      issuer="formline", options={"require": ["exp", "iat", "iss", "aud"]})


async def authenticated(request: Request, authorization: Annotated[str | None, Header()] = None) -> Actor:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Sign in required")
    try:
        claims = verify(request, authorization[7:], "formline-access")
        tenant, subject, session_id = (claims[k] for k in ("tenant", "sub", "sid"))
    except (jwt.InvalidTokenError, KeyError):
        raise HTTPException(401, "Session expired")
    store = request.app.state.store
    session = await store.get("refresh_sessions", tenant, session_id)
    user = await store.get("users", tenant, subject)
    if (not session or session["revoked"] or session["user_id"] != subject
            or parse_time(session["expires_at"]) <= now() or not user
            or (user["demo"] and not request.app.state.config.demo)):
        raise HTTPException(401, "Session expired")
    if user.get("login_setup") and request.scope["route"].endpoint not in (me, change_password, logout):
        deny("Change your temporary password first")
    return await context(store, user, session)


Current = Annotated[Actor, Depends(authenticated)]


class RefreshInput(BaseModel):
    refresh_token: str | None = Field(default=None, max_length=512)


def csrf(request: Request):
    origin = request.headers.get("origin")
    origins = [value.strip() for value in request.app.state.config.allowed_origins.split(",") if value.strip()]
    same_host = bool(origin and urlparse(origin).hostname == (request.headers.get("host") or "").split(":", 1)[0])
    if request.headers.get("x-formline-client") != "web" or (origin and origin not in origins and not same_host):
        deny("Invalid browser request origin")


def set_cookie(request: Request, response: Response, token: str, max_age: int | None):
    response.set_cookie(COOKIE, token, httponly=True, secure=request.app.state.config.environment == "production",
                        samesite="strict", max_age=max_age, path="/api/v1/auth")


def auth_response(request: Request, response: Response, actor: Actor, secret: str, native: bool):
    access = sign(request, {"sub": actor.user["id"], "tenant": actor.tenant_id, "sid": actor.session["id"]},
                  "formline-access", request.app.state.config.access_minutes * 60)
    token = ".".join((actor.tenant_id, actor.session["id"], secret))
    response.headers["Cache-Control"] = "no-store"
    data = {**profile(actor), "access_token": access, "token_type": "bearer"}
    if native:
        data["refresh_token"] = token
    else:
        remaining = max(0, int((parse_time(actor.session["expires_at"]) - now()).total_seconds()))
        set_cookie(request, response, token, remaining if actor.session["remember"] else None)
    return data


async def login_limit(request: Request, username: str):
    key = digest(f'{request.client.host if request.client else "unknown"}:{username.casefold()}')
    redis = request.app.state.redis
    if redis is not None:
        async with redis.pipeline(transaction=True) as pipe:
            count, _ = await pipe.incr("formline:login:" + key).expire("formline:login:" + key, 60, nx=True).execute()
    else:
        bucket = request.app.state.login_attempts
        current = int(now().timestamp()) // 60
        if len(bucket) > 4096:
            bucket.clear()
        minute, previous = bucket.get(key, (current, 0))
        count = previous + 1 if minute == current else 1
        bucket[key] = (current, count)
    if count > 12:
        raise HTTPException(429, "Too many sign-in attempts. Try again in a minute.")


@router.get("/options")
async def login_options(request: Request):
    return {"demo": request.app.state.config.demo}


@router.post("/login")
async def login(payload: Credentials, request: Request, response: Response):
    native = request.headers.get("x-formline-client") == "native"
    if not native:
        csrf(request)
    try:
        phone = mobile_number(payload.username)
    except ValueError:
        phone = None
    await login_limit(request, phone or payload.username)
    store = request.app.state.store
    username = payload.username.casefold()
    candidates = []
    workspaces = ([payload.tenant] if payload.tenant else
                  [PLATFORM, *(t["id"] for t in await store.find("tenants", PLATFORM) if t["status"] != "provisioning")]
                  if request.app.state.config.demo else [PLATFORM])
    for tenant in workspaces:
        user = await store.get("users", tenant, username)
        if phone and user is None:
            matches = await store.find("users", tenant, login_phone=phone)
            if matches:
                user = matches[0]
        if user is None and "@" in username:
            matches = await store.find("users", tenant, email=username)
            user = matches[0] if len(matches) == 1 else None
        if user and user.get("login_phone") and user["login_phone"] != phone:
            continue
        if user is not None and (request.app.state.config.demo or not user["demo"]):
            candidates.append(user)
    user = candidates[0] if len(candidates) == 1 else None
    stored_password = user.get("password", user.get("password_hash", "")) if user else ""
    valid = await check_password(stored_password, payload.password)
    setup = user.get("login_setup") if user else None
    if not user or not valid or (setup and (
            not payload.setup_code or not setup["digest"] or parse_time(setup["expires_at"]) <= now()
            or not hmac.compare_digest(setup["digest"], digest(payload.setup_code)))):
        raise HTTPException(401, "Invalid credentials or workspace")
    if not stored_password.startswith("$argon2"):
        encoded = await run_in_threadpool(password_hasher.hash, payload.password)

        def migrate(current):
            if current.get("password", current.get("password_hash", "")) != stored_password:
                raise HTTPException(401, "Invalid credentials or workspace")
            updated = {key: value for key, value in current.items() if key != "password"}
            return {**updated, "password_hash": encoded}

        user = await store.change("users", user["tenant_id"], user["id"], migrate)
    secret = token_urlsafe(40)
    expiry = now() + (timedelta(days=request.app.state.config.refresh_days) if payload.remember else timedelta(hours=12))
    if setup:
        expiry = now() + timedelta(minutes=30)
    revision = await member_access_revision(store, user) if user["role"] in CUSTOMERS else None
    revisions = {"member_access_revision": revision, "credential_revision": user.get("credential_revision")}
    actor = await context(store, user, revisions)
    if setup:
        def redeem(current):
            if (current.get("login_setup") != setup or current.get("credential_revision") != user.get("credential_revision")
                    or parse_time(setup["expires_at"]) <= now()):
                raise HTTPException(401, "Invalid credentials or workspace")
            return {**current, "login_setup": {**setup, "digest": None}}

        if not await store.change("users", user["tenant_id"], user["id"], redeem):
            raise HTTPException(401, "Invalid credentials or workspace")
    session = await store.add("refresh_sessions", user["tenant_id"], {
        "user_id": user["id"], "digest": digest(secret), "revoked": False, "created_at": stamp(),
        "expires_at": expiry.isoformat(), "purge_at": expiry, "remember": payload.remember,
        **revisions,
    }, uuid4().hex)
    actor.session = session
    return auth_response(request, response, actor, secret, native)


@router.post("/refresh")
async def refresh(request: Request, response: Response, payload: RefreshInput | None = Body(default=None)):
    native = request.headers.get("x-formline-client") == "native"
    if not native:
        csrf(request)
    token = (payload.refresh_token if payload else None) if native else request.cookies.get(COOKIE)
    if not token or len(token) > 512:
        raise HTTPException(401, "Session expired")
    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(401, "Session expired")
    tenant, key, old_secret = parts
    if not all(parts):
        raise HTTPException(401, "Session expired")
    store = request.app.state.store
    next_secret = token_urlsafe(40)

    def rotate(session):
        if session["revoked"] or parse_time(session["expires_at"]) <= now() or not hmac.compare_digest(session["digest"], digest(old_secret)):
            raise HTTPException(401, "Session expired")
        return {**session, "digest": digest(next_secret)}

    session = await store.change("refresh_sessions", tenant, key, rotate)
    user = await store.get("users", tenant, session["user_id"]) if session else None
    if not user or (user["demo"] and not request.app.state.config.demo):
        raise HTTPException(401, "Session expired")
    return auth_response(request, response, await context(store, user, session), next_secret, native)


@router.get("/me")
async def me(actor: Current):
    return profile(actor)


@router.get("/sessions")
async def sessions(actor: Current):
    return [{k: s[k] for k in ("id", "created_at", "expires_at")} |
            {"revoked": s["revoked"] or s.get("credential_revision") != actor.user.get("credential_revision")}
            for s in await actor.store.find("refresh_sessions", actor.tenant_id, user_id=actor.user["id"])]


@router.delete("/sessions/{key}", status_code=204)
async def revoke(key: str, actor: Current):
    def apply(session):
        if session["user_id"] != actor.user["id"]:
            missing()
        return {**session, "revoked": True}

    if await actor.store.change("refresh_sessions", actor.tenant_id, key, apply) is None:
        missing()


@router.post("/logout", status_code=204)
async def logout(response: Response, actor: Current):
    await actor.store.change("refresh_sessions", actor.tenant_id, actor.session["id"],
                             lambda session: {**session, "revoked": True})
    response.delete_cookie(COOKIE, path="/api/v1/auth")


@router.post("/password")
async def change_password(payload: Password, actor: Current):
    stored_password = actor.user.get("password", actor.user.get("password_hash", ""))
    if not await check_password(stored_password, payload.current):
        raise HTTPException(422, "Current password is incorrect")
    if payload.current == payload.password:
        raise HTTPException(422, "Choose a different password")
    encoded = await run_in_threadpool(password_hasher.hash, payload.password)

    def update(user):
        current_password = user.get("password", user.get("password_hash", ""))
        if current_password != stored_password:
            raise Conflict("Password changed concurrently")
        updated = {key: value for key, value in user.items() if key != "password"}
        return {**updated, "password_hash": encoded, "must_change_password": False, "login_setup": None}

    await actor.store.change("users", actor.tenant_id, actor.user["id"], update)
    for session in await actor.store.find("refresh_sessions", actor.tenant_id, user_id=actor.user["id"]):
        if session["id"] != actor.session["id"]:
            await actor.store.change("refresh_sessions", actor.tenant_id, session["id"],
                                     lambda row: {**row, "revoked": True})
    return {"changed": True}

