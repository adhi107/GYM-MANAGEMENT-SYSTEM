from datetime import UTC, date, datetime, timedelta
import re
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator

from .store import PLATFORM, Store

FEATURES = {
    "members": "Members", "memberships": "Memberships", "attendance": "Attendance",
    "progress": "Progress tracking", "workouts": "Workouts", "nutrition": "Nutrition", "classes": "Classes",
    "trainers": "Training", "finance": "Finance", "payments": "Online payments",
    "inventory": "Inventory", "equipment": "Equipment", "crm": "Lead management",
    "lockers": "Lockers", "payroll": "Payroll", "notifications": "Notifications",
    "wellness": "Wellness", "analytics": "Analytics", "exports": "Data export",
    "public": "Public booking", "qr": "QR check-in",
}
DEPENDENCIES = {"qr": "attendance", "payments": "finance", "memberships": "members",
                "progress": "members", "workouts": "members", "nutrition": "members", "exports": "members"}
OWNER = {"dashboard", "settings", "manage_roles", *FEATURES}
ROLE_PERMISSIONS = {
    "superadmin": {"platform"}, "platform_support": {"platform_read"},
    "platform_finance": {"platform_read", "platform_billing"},
    "owner": OWNER, "manager": OWNER - {"settings", "manage_roles"},
    "administrator": OWNER - {"settings", "manage_roles"},
    "receptionist": {"dashboard", "members", "memberships", "attendance", "classes", "qr"},
    "trainer": {"dashboard", "members", "progress", "workouts", "nutrition", "trainers", "classes", "attendance"},
    "coach": {"dashboard", "members", "workouts", "nutrition", "trainers", "classes"},
    "nutrition": {"dashboard", "members", "wellness", "nutrition"},
    "accountant": {"dashboard", "finance", "payments", "payroll"},
    "maintenance": {"dashboard", "equipment", "lockers"},
    "customer": {"dashboard", "memberships", "attendance", "progress", "workouts", "nutrition", "classes",
                 "trainers", "wellness", "notifications", "qr"},
}
for role in ("trial_member", "family_member", "corporate_member"):
    ROLE_PERMISSIONS[role] = ROLE_PERMISSIONS["customer"]
CUSTOMERS = {"customer", "trial_member", "family_member", "corporate_member"}
COACHES = {"trainer", "coach", "nutrition"}
FULL_MEMBER_ACCESS = {"owner", "manager", "administrator"}
ACTIVE_MEMBER = {"active", "trial"}


def now() -> datetime:
    return datetime.now(UTC)


def stamp() -> str:
    return now().isoformat()


def local_today(tenant: dict) -> date:
    return now().astimezone(ZoneInfo(tenant["timezone"])).date()


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value)


def attendance_seconds(start: str, end: str) -> int:
    seconds = int((parse_time(end) - parse_time(start)).total_seconds())
    if seconds < 0:
        raise HTTPException(422, "Check-out cannot precede check-in")
    return seconds


def missing(message: str = "Record not found"):
    raise HTTPException(404, message)


def deny(message: str = "Access denied"):
    raise HTTPException(403, message)


async def audit(store: Store, tenant: str, actor: str, action: str, subject: str, **details):
    entry = {
        "actor_id": actor, "action": action, "subject_id": subject,
        "details": details, "created_at": stamp(),
    }
    if details.get("actor_workspace") == PLATFORM:
        await store.add("audit_logs", PLATFORM, {**entry, "workspace_id": tenant})
    if tenant != PLATFORM or details.get("actor_workspace") != PLATFORM:
        await store.add("audit_logs", tenant, entry)


async def entitlements(store: Store, tenant: dict) -> set[str]:
    subscription = await store.get("tenant_subscriptions", tenant["id"], "current")
    if not subscription or not subscription_available(tenant, subscription):
        return set()
    plan = await store.get("platform_plans", PLATFORM, subscription["plan_id"])
    overrides = await store.find("tenant_feature_overrides", tenant["id"])
    return resolve_modules(tenant, plan, overrides)


def subscription_available(tenant, subscription):
    if not subscription or tenant["status"] not in {"active", "trial"}:
        return False
    until = subscription.get("expires_on")
    return not until or local_today(tenant) <= date.fromisoformat(until) + timedelta(days=subscription["grace_days"])


def resolve_modules(tenant, plan, overrides):
    if plan and plan.get("workspace_id") not in {None, tenant["id"]}:
        plan = None
    enabled = set(plan["features"]) if plan else set()
    today = local_today(tenant).isoformat()
    for override in overrides:
        expiry = override.get("expires_on")
        if expiry and today > expiry:
            continue
        if override["enabled"]:
            enabled.add(override["id"])
        else:
            enabled.discard(override["id"])
    return {feature for feature in enabled if DEPENDENCIES.get(feature, feature) in enabled}


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


Label = Annotated[str, Field(min_length=1, max_length=120)]
Identifier = Annotated[str, Field(min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9_-]+$")]
Money = Annotated[int, Field(ge=0, le=1_000_000_000_000, strict=True)]
PositiveMoney = Annotated[int, Field(gt=0, le=1_000_000_000_000, strict=True)]


def mobile_number(value: str) -> str:
    number = re.sub(r"[ ().-]", "", value)
    if re.fullmatch(r"(?:0|91)?[6-9][0-9]{9}", number):
        number = "+91" + number[-10:]
    if not re.fullmatch(r"\+[1-9][0-9]{7,14}", number):
        raise ValueError("Enter an Indian mobile number or include the international country code")
    if number.startswith("+91") and not re.fullmatch(r"\+91[6-9][0-9]{9}", number):
        raise ValueError("Enter a valid Indian mobile number")
    return number


MobileNumber = Annotated[str, Field(max_length=30), AfterValidator(mobile_number)]
TemporaryPassword = Annotated[str, Field(min_length=14, max_length=256)]


class AccountInput(Input):
    phone: MobileNumber | None = None
    username: Identifier | None = None
    password: TemporaryPassword | None = None

    @model_validator(mode="after")
    def sign_in_method(self):
        if self.phone and (self.username or self.password) or not self.phone and not (self.username and self.password):
            raise ValueError("Provide a mobile number or a username with a temporary password")
        return self


class PhoneSetupInput(Input):
    phone: MobileNumber


class Credentials(Input):
    username: Annotated[str, Field(min_length=1, max_length=160)]
    password: Annotated[str, Field(min_length=1, max_length=256)]
    tenant: Identifier | None = None
    remember: bool = True
    setup_code: str | None = Field(default=None, max_length=80)


class Password(Input):
    current: Annotated[str, Field(min_length=1, max_length=256)]
    password: Annotated[str, Field(min_length=14, max_length=256)]


class TenantInput(Input):
    name: Label
    slug: Annotated[str, Field(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=48)]
    owner_phone: MobileNumber | None = None
    owner_username: Identifier | None = None
    owner_name: Label
    owner_password: TemporaryPassword | None = None
    plan_id: Identifier = "professional"
    branch_name: Label = "Main branch"
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")] = "INR"
    timezone: Label = "Asia/Kolkata"
    language: Annotated[str, Field(pattern=r"^[a-z]{2}(?:-[A-Z]{2})?$")] = "en"
    accent: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] = "#c7f861"

    @model_validator(mode="after")
    def owner_sign_in_method(self):
        AccountInput(phone=self.owner_phone, username=self.owner_username, password=self.owner_password)
        return self

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value):
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("Use an IANA timezone") from error
        return value


class TenantUpdate(Input):
    name: Label | None = None
    status: Literal["active", "trial", "suspended"] | None = None
    accent: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None


class SubscriptionInput(Input):
    plan_id: Identifier
    expires_on: date | None = None
    grace_days: int = Field(default=0, ge=0, le=90)


class OverrideInput(Input):
    enabled: bool
    expires_on: date | None = None


class PlatformPlan(Input):
    name: Label
    features: list[Identifier] = Field(max_length=len(FEATURES))
    price_minor: Money
    member_limit: int = Field(gt=0, le=10_000_000)
    branch_limit: int = Field(gt=0, le=100_000)
    retired: bool = False
    workspace_id: Identifier | None = None


def tenant_logo_url(tenant):
    asset = tenant.get("logo_id")
    return f'/api/v1/public/{tenant["slug"]}/logo/{asset}' if asset else None


class MemberInput(Input):
    name: Label
    email: str = Field(default="", max_length=160, pattern=r"^$|^[^\s@]+@[^\s@]+\.[^\s@]+$")
    phone: str = Field(default="", max_length=30, pattern=r"^[0-9+(). -]*$")
    branch_id: Identifier = "main"
    status: Literal["active", "inactive", "suspended", "archived", "trial"] = "active"
    trainer_id: Identifier | None = None
    joined_on: date | None = None
    goal: str = Field(default="", max_length=300)
    baseline_kg: float | None = Field(default=None, gt=0, le=600)
    progress_consent: bool = False
    username: Identifier | None = None
    password: Annotated[str, Field(min_length=14, max_length=256)] | None = None
    phone_login: bool = False

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        return value.lower()


class MemberPatch(Input):
    name: Label | None = None
    phone: str | None = Field(default=None, max_length=30, pattern=r"^[0-9+(). -]*$")
    status: Literal["active", "inactive", "suspended", "archived", "trial"] | None = None
    progress_consent: bool | None = None
    goal: str | None = Field(default=None, max_length=300)


class GymPlan(Input):
    name: Label
    duration_days: int = Field(ge=1, le=36525)
    duration_months: int | None = Field(default=None, ge=1, le=120)
    price_minor: Money
    joining_fee_minor: Money = 0
    description: str = Field(default="", max_length=400)
    collection: Label | None = None
    highlights: list[Label] = Field(default_factory=list, max_length=6)
    offer: str | None = Field(default=None, max_length=160)


class PlanPresentation(Input):
    collection: Label | None = None
    description: str = Field(default="", max_length=400)
    highlights: list[Label] = Field(default_factory=list, max_length=6)
    offer: str | None = Field(default=None, max_length=160)


class PlanUpdate(PlanPresentation):
    name: Label
    price_minor: Money
    joining_fee_minor: Money
    retired: bool = False
    version: int = Field(ge=1)


class MembershipInput(Input):
    member_id: Identifier
    plan_id: Identifier
    starts_on: date | None = None


class FreezeInput(Input):
    days: int = Field(ge=1, le=90)


class AttendanceInput(Input):
    member_id: Identifier | None = None
    branch_id: Identifier | None = None
    qr_token: str | None = Field(default=None, max_length=4096)


class CorrectionInput(Input):
    check_out: datetime
    reason: Label

    @field_validator("check_out")
    @classmethod
    def timezone_required(cls, value):
        if value.utcoffset() is None:
            raise ValueError("Include a timezone offset")
        return value


class MeasurementInput(Input):
    member_id: Identifier | None = None
    metric: Literal["weight", "height", "waist", "chest", "arm", "hip", "thigh", "body_fat", "muscle_mass", "heart_rate"]
    value: float = Field(gt=0, le=1000, allow_inf_nan=False)
    source: Literal["measured", "device_estimate"] = "measured"
    notes: str = Field(default="", max_length=300)


class WorkoutInput(Input):
    member_id: Identifier | None = None
    title: Label
    sets: int = Field(ge=1, le=100)
    reps: int = Field(ge=1, le=500)
    load_kg: float = Field(default=0, ge=0, le=1000, allow_inf_nan=False)
    minutes: int = Field(default=0, ge=0, le=600)
    notes: str = Field(default="", max_length=400)


class PaymentInput(Input):
    member_id: Identifier
    description: Label
    amount_minor: PositiveMoney
    method: Literal["cash", "upi", "card", "transfer"]
    reference: str = Field(default="", max_length=120)
    idempotency_key: Identifier


class ExpenseInput(Input):
    description: Label
    category: Label
    branch_id: Identifier = "main"
    amount_minor: PositiveMoney
    incurred_on: date | None = None
    vendor: str = Field(default="", max_length=120)
    reference: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=400)
    idempotency_key: Identifier


class ExpenseCorrection(Input):
    description: Label
    category: Label
    amount_minor: PositiveMoney
    incurred_on: date
    vendor: str = Field(default="", max_length=120)
    reference: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=400)
    reason: Label
    version: int = Field(ge=1)


class ClassDetails(Input):
    title: Label
    instructor: Label
    starts_at: datetime
    capacity: int = Field(ge=1, le=500)
    duration_minutes: int = Field(default=60, ge=5, le=480)
    reminder_minutes: int = Field(default=30, ge=0, le=1440)

    @field_validator("starts_at")
    @classmethod
    def timezone_required(cls, value):
        if value.utcoffset() is None:
            raise ValueError("Include a timezone offset")
        return value


class ClassInput(ClassDetails):
    branch_id: Identifier = "main"
    member_ids: list[Identifier] = Field(default_factory=list, max_length=500)
    private: bool = False
    request_id: Identifier | None = None


class ClassUpdate(ClassDetails):
    version: int = Field(ge=1)


class ClassCancellation(Input):
    reason: Label
    version: int = Field(ge=1)


class RoleInput(Input):
    name: Label
    permissions: list[Identifier] = Field(max_length=40)


class StaffInput(AccountInput):
    name: Label
    role: Identifier
    branch_ids: list[Identifier] = Field(default_factory=list, max_length=100)

