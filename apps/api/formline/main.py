from contextlib import asynccontextmanager
import logging
import time
from secrets import token_urlsafe
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from redis.asyncio import Redis

from . import auth, branding, dashboard, equipment, extras, finance, food_reference, meal_import, nutrition, operations, platform, profile, workout_library
from .config import Settings, settings
from .fitness_zone import SLUG as FITNESS_ZONE, install_flyer_plans
from .seed import demo_data
from .store import PLATFORM, Conflict, Store

logger = logging.getLogger("uvicorn.error.formline")
API_REVISION = 4
requests = Counter("formline_http_requests", "Completed API requests", ("method", "status"))
latency = Histogram("formline_http_duration_seconds", "API request duration", ("method",))


def create_app(config: Settings | None = None):
    config = config or settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store = Store(config.database_url, config.database_name)
        cache = Redis.from_url(config.redis_url, socket_connect_timeout=3, socket_timeout=3) if config.redis_url else None
        app.state.store = store
        app.state.redis = cache
        app.state.login_attempts = {}
        try:
            await store.initialize()
            if cache is not None:
                await cache.ping()
            await platform.default_plans(store)
            fitness_zone = await store.get("tenants", PLATFORM, FITNESS_ZONE)
            if fitness_zone and fitness_zone["status"] != "provisioning":
                await install_flyer_plans(store)
            if config.demo:
                await demo_data(store)
            if config.bootstrap_user and config.bootstrap_password:
                user = config.bootstrap_user.casefold()
                if not await store.get("users", PLATFORM, user):
                    try:
                        await auth.create_user(store, PLATFORM, user, config.bootstrap_password, "Platform administrator",
                                               "superadmin", must_change=True)
                    except Conflict:
                        if not await store.get("users", PLATFORM, user):
                            raise
            yield
        finally:
            await store.close()
            if cache is not None:
                await cache.aclose()

    app = FastAPI(title="Formline Fitness API", version="1.0.0", lifespan=lifespan,
                  docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
    app.state.config = config
    app.state.secret = config.jwt_secret or token_urlsafe(48)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(CORSMiddleware, allow_origins=config.allowed_origins.split(","), allow_credentials=True,
                       allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
                       allow_headers=["Authorization", "Content-Type", "X-Formline-Client"])

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request.state.request_id = uuid4().hex
        start = time.monotonic()
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "same-origin"
        is_api_request = request.url.path.startswith("/api/")
        if is_api_request:
            response.headers.setdefault("Cache-Control", "no-store")
        elapsed = time.monotonic() - start
        requests.labels(request.method, response.status_code).inc()
        latency.labels(request.method).observe(elapsed)
        if is_api_request or response.status_code >= 500:
            route = getattr(request.scope.get("route"), "path", "<unmatched>")
            logger.log(logging.WARNING if response.status_code >= 500 else logging.INFO,
                       "request method=%s route=%s status=%s request_id=%s duration_ms=%s",
                       request.method, route, response.status_code, request.state.request_id, int(elapsed * 1000))
        return response

    def error_response(request, status, message, errors=None):
        body = {"detail": message, "request_id": request.state.request_id}
        if errors:
            body["errors"] = errors
        return JSONResponse(body, status_code=status)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, error: HTTPException):
        response = error_response(request, error.status_code, error.detail)
        if error.headers:
            response.headers.update(error.headers)
        return response

    @app.exception_handler(RequestValidationError)
    async def input_error(request: Request, error: RequestValidationError):
        details = [{"field": ".".join(str(part) for part in item["loc"]), "message": item["msg"]}
                   for item in error.errors()]
        return error_response(request, 422, "Check the submitted information", details)

    @app.exception_handler(Conflict)
    async def conflict_error(request: Request, error: Conflict):
        return error_response(request, 409, str(error))

    @app.get("/health")
    async def health(request: Request):
        await request.app.state.store.ready()
        if request.app.state.redis is not None:
            await request.app.state.redis.ping()
        return {"status": "ready", "api_revision": API_REVISION}

    @app.get("/metrics", include_in_schema=False)
    async def metrics():
        return Response(generate_latest(), headers={"Content-Type": CONTENT_TYPE_LATEST})

    for router in (auth.router, platform.router, operations.router, finance.router, dashboard.router,
                   extras.router, profile.router, workout_library.router, nutrition.router, branding.router,
                   equipment.router, food_reference.router, meal_import.router):
        app.include_router(router, prefix="/api/v1")
    return app


app = create_app()

