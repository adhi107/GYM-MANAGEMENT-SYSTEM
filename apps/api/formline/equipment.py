from fastapi import APIRouter
from pydantic import Field

from .auth import Current
from .domain import ACTIVE_MEMBER, Identifier, Input, audit, deny, missing, stamp
from .equipment_catalogue import CATALOGUE
from .extras import Asset, asset_add
from .operations import branch_exists
from .store import Conflict


router = APIRouter(prefix="/equipment", tags=["Equipment"])


class EquipmentSelection(Input):
    catalogue_id: Identifier
    asset_code: Identifier
    branch_id: Identifier = "main"


class EquipmentRegistration(Input):
    catalogue_ids: list[Identifier] = Field(min_length=1, max_length=len(CATALOGUE))
    branch_id: Identifier = "main"


@router.get("/catalogue")
async def catalogue(actor: Current):
    actor.require("dashboard", "equipment")
    return [{"id": key, **guide} for key, guide in CATALOGUE.items()]


@router.post("/from-catalogue", status_code=201)
async def add_catalogue_asset(payload: EquipmentSelection, actor: Current):
    actor.require("equipment")
    guide = CATALOGUE.get(payload.catalogue_id)
    if not guide:
        missing("Equipment guide is unavailable")
    return await asset_add(Asset(**payload.model_dump(), name=guide["name"]), actor)


@router.post("/catalogue/register", status_code=201)
async def register_catalogue_assets(payload: EquipmentRegistration, actor: Current):
    actor.require("equipment")
    await branch_exists(actor, payload.branch_id)
    identifiers = dict.fromkeys(payload.catalogue_ids)
    if unknown := identifiers.keys() - CATALOGUE.keys():
        missing("Equipment guides are unavailable: " + ", ".join(sorted(unknown)))
    result = []
    for identifier in identifiers:
        code = "CAT-" + identifier.upper()
        asset = Asset(name=CATALOGUE[identifier]["name"], branch_id=payload.branch_id,
                      asset_code=code, catalogue_id=identifier)
        row = await actor.store.ensure("equipment", actor.tenant_id, payload.branch_id+"-"+code.casefold(), {
            **asset.model_dump(mode="json"), "created_at": stamp(),
        })
        if row.get("catalogue_id") != identifier or row["branch_id"] != payload.branch_id:
            raise Conflict("An existing asset uses code " + code)
        result.append(row)
    return result


async def assignable_asset(actor, asset_id):
    actor.require("equipment")
    actor.require("members")
    asset = await actor.store.get("equipment", actor.tenant_id, asset_id)
    if not asset:
        missing("Equipment is unavailable")
    actor.branch(asset["branch_id"])
    return asset


@router.get("/{asset_id}/assignments")
async def equipment_assignments(asset_id: str, actor: Current):
    asset = await assignable_asset(actor, asset_id)
    rows = await actor.store.find("equipment_assignments", actor.tenant_id, equipment_id=asset_id)
    members = {row["id"]: row for row in await actor.store.find("members", actor.tenant_id, branch_id=asset["branch_id"])}
    return [{"member_id": key, "member_name": members[key]["name"]} for row in rows
            if (key := row["member_id"]) in members]


@router.put("/{asset_id}/assignments/{member_id}")
async def assign_equipment(asset_id: str, member_id: Identifier, actor: Current):
    asset = await assignable_asset(actor, asset_id)
    member = await actor.member(member_id)
    if asset["branch_id"] != member["branch_id"]:
        raise Conflict("Choose equipment at the member's branch")
    if asset["status"] != "operational" or member["status"] not in ACTIVE_MEMBER:
        raise Conflict("Choose operational equipment and an active or trial member")
    await actor.store.ensure("equipment_assignments", actor.tenant_id, f"{asset_id}:{member_id}", {
        "equipment_id": asset_id, "member_id": member_id, "created_at": stamp(),
    })
    await audit(actor.store, actor.tenant_id, actor.user["id"], "equipment.assigned", asset_id, member_id=member_id)
    return {"member_id": member_id}


@router.delete("/{asset_id}/assignments/{member_id}", status_code=204)
async def remove_assignment(asset_id: str, member_id: Identifier, actor: Current):
    await assignable_asset(actor, asset_id)
    if not await actor.store.delete("equipment_assignments", actor.tenant_id, f"{asset_id}:{member_id}"):
        missing("Equipment assignment is unavailable")
    await audit(actor.store, actor.tenant_id, actor.user["id"], "equipment.unassigned", asset_id, member_id=member_id)


@router.get("/assigned")
async def my_equipment(actor: Current):
    actor.require("dashboard", "equipment")
    if not actor.customer:
        deny()
    member = await actor.member()
    assignments = await actor.store.find("equipment_assignments", actor.tenant_id, member_id=member["id"])
    result = []
    for assignment in assignments:
        asset = await actor.store.get("equipment", actor.tenant_id, assignment["equipment_id"])
        if asset and asset["branch_id"] == member["branch_id"]:
            result.append({"id": asset["id"], "name": asset["name"], "status": asset["status"],
                           "asset_code": asset["asset_code"], "instructions": asset.get("instructions", ""),
                           "guide": CATALOGUE.get(asset.get("catalogue_id"))})
    return sorted(result, key=lambda asset: asset["name"].casefold())
