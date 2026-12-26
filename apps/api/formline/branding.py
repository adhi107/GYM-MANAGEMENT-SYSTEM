import base64
from io import BytesIO

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from PIL import Image, ImageOps

from .auth import Current
from .domain import Identifier, audit, missing, stamp, tenant_logo_url
from .store import PLATFORM

router = APIRouter(tags=["Gym branding"])
MAX_UPLOAD = 2 * 1024 * 1024
IMAGE_FORMATS = ("PNG", "JPEG", "WEBP")


def logo_png(data):
    try:
        with Image.open(BytesIO(data), formats=IMAGE_FORMATS) as source:
            if source.width * source.height > 16_000_000 or getattr(source, "n_frames", 1) != 1:
                raise ValueError()
            image = ImageOps.exif_transpose(source).convert("RGBA")
            image.thumbnail((384, 384), Image.Resampling.LANCZOS)
            clean = Image.new("RGBA", image.size)
            clean.paste(image)
            output = BytesIO()
            clean.save(output, "PNG")
            return base64.b64encode(output.getvalue()).decode("ascii")
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Choose a valid PNG, JPEG, or WebP image under 16 megapixels") from error


async def public_brand_tenant(request, slug):
    tenant = await request.app.state.store.get("tenants", PLATFORM, slug)
    if not tenant or tenant["status"] not in {"active", "trial"}:
        missing()
    return tenant


@router.get("/public/{slug}/branding")
async def public_branding(slug: Identifier, request: Request):
    tenant = await public_brand_tenant(request, slug)
    return {field: tenant[field] for field in ("slug", "name", "accent")} | {"logo_url": tenant_logo_url(tenant)}


@router.get("/public/{slug}/logo/{asset_id}", response_class=Response)
async def public_logo(slug: Identifier, asset_id: Identifier, request: Request):
    tenant = await public_brand_tenant(request, slug)
    if tenant.get("logo_id") != asset_id:
        missing()
    asset = await request.app.state.store.get("tenant_assets", tenant["id"], asset_id)
    if not asset:
        missing()
    return Response(base64.b64decode(asset["png"]), media_type="image/png",
                    headers={"Cache-Control": "public, max-age=300", "Content-Security-Policy": "default-src 'none'"})


async def change_logo(actor, tenant_id, asset_id):
    previous_asset = None

    def update(row):
        nonlocal previous_asset
        previous_asset = row.get("logo_id")
        return {**row, "logo_id": asset_id}

    row = await actor.store.change("tenants", PLATFORM, tenant_id, update)
    if not row:
        missing()
    if previous_asset and previous_asset != asset_id:
        await actor.store.delete("tenant_assets", tenant_id, previous_asset)
    await audit(actor.store, tenant_id, actor.user["id"], "branding.logo_uploaded" if asset_id else "branding.logo_removed",
                tenant_id, actor_workspace=actor.tenant_id)
    return {"logo_url": tenant_logo_url(row)}


@router.put("/platform/tenants/{tenant_id}/logo")
async def upload_logo(tenant_id: Identifier, request: Request, actor: Current):
    actor.require("platform")
    if not await actor.store.get("tenants", PLATFORM, tenant_id):
        missing()
    content = bytearray()
    async for chunk in request.stream():
        if len(content) + len(chunk) > MAX_UPLOAD:
            raise HTTPException(413, "Choose an image up to 2 MB")
        content.extend(chunk)
    encoded = await run_in_threadpool(logo_png, content)
    asset = await actor.store.add("tenant_assets", tenant_id, {"png": encoded, "created_at": stamp()})
    return await change_logo(actor, tenant_id, asset["id"])


@router.delete("/platform/tenants/{tenant_id}/logo")
async def remove_logo(tenant_id: Identifier, actor: Current):
    actor.require("platform")
    return await change_logo(actor, tenant_id, None)
