import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import { assertSameOrigin, getClientIp } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  deleteOffer,
  getOfferById,
  CatalogError,
  updateOffer,
  updateOfferSchema,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import {
  optionalCatalogViewer,
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async () => {
    const { id } = await context.params;
    const viewer = await optionalCatalogViewer();
    let offer;
    if (viewer?.isPlatformAdmin) {
      offer = await getOfferById(getDb(), id);
    } else if (viewer) {
      try {
        offer = await getOfferById(getDb(), id, { publicOnly: true });
      } catch (error) {
        if (
          !(error instanceof CatalogError) ||
          error.code !== "OFFER_NOT_FOUND"
        )
          throw error;
        offer = await withTenant(viewer, "company:read", (tx) =>
          getOfferById(tx, id),
        );
      }
    } else {
      offer = await getOfferById(getDb(), id, { publicOnly: true });
    }
    return NextResponse.json(
      { offer },
      { headers: { "Cache-Control": "no-store" } },
    );
  }, request);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const { id } = await context.params;
    const viewer = await requireSupplierCatalogAccess({
      request,
      correlationId,
    });
    const body = await request.json();
    resolveSupplierOrganizationId(viewer, body?.supplierOrganizationId);
    const input = updateOfferSchema.parse(body);
    const offer = await withTenant(viewer, "company:read", (tx) =>
      updateOffer(tx, id, input, {
        actorUserId: viewer.userId,
        availabilitySource: "MANUAL",
      }),
    );
    if (
      input.availabilityStatus !== undefined ||
      input.availabilityQuantity !== undefined
    ) {
      await recordAuditEvent(getDb(), {
        organizationId: viewer.organizationId,
        actorUserId: viewer.userId,
        action: "catalog.offer.availability_updated",
        entityType: "supplier_offer",
        entityId: offer.id,
        outcome: "SUCCESS",
        source: "API",
        correlationId,
        ip: getClientIp(request),
        metadata: {
          status: offer.availability.status,
          quantity: offer.availability.quantity,
          availabilitySource: offer.availability.source,
        },
      });
    }
    return NextResponse.json({ offer });
  }, request);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const { id } = await context.params;
    const viewer = await requireSupplierCatalogAccess({
      request,
      correlationId,
    });
    await withTenant(viewer, "company:read", (tx) => deleteOffer(tx, id));
    return NextResponse.json({ deleted: true });
  }, request);
}
