import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import { assertSameOrigin, getClientIp } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  listOfferAvailabilityHistory,
  updateOfferAvailability,
  updateOfferAvailabilitySchema,
} from "@/modules/catalog";
import {
  requireSupplierCatalogAccess,
  requireSupplierCatalogReadAccess,
} from "@/modules/catalog/access";
import { respondCatalog } from "@/modules/catalog/http";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    const { id } = await context.params;
    const viewer = await requireSupplierCatalogReadAccess({
      request,
      correlationId,
    });
    const history = await withTenant(viewer, "company:read", (tx) =>
      listOfferAvailabilityHistory(tx, id),
    );
    return NextResponse.json(
      { history },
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
    const input = updateOfferAvailabilitySchema.parse(body);
    const result = await withTenant(viewer, "company:read", (tx) =>
      updateOfferAvailability(tx, id, input, {
        actorUserId: viewer.userId,
      }),
    );

    await recordAuditEvent(getDb(), {
      organizationId: viewer.organizationId,
      actorUserId: viewer.userId,
      action: "catalog.offer.availability_updated",
      entityType: "supplier_offer",
      entityId: result.offer.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      ip: getClientIp(request),
      metadata: {
        previousStatus: result.previousStatus,
        status: result.offer.availability.status,
        previousQuantity: result.previousQuantity,
        quantity: result.offer.availability.reportedQuantity,
        availabilitySource: result.offer.availability.source,
        historyId: result.historyEntry.id,
      },
    });

    return NextResponse.json(
      { offer: result.offer, historyEntry: result.historyEntry },
      { headers: { "Cache-Control": "no-store" } },
    );
  }, request);
}
