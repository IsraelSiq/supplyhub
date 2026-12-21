import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import { assertSameOrigin, getClientIp } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { createOffer, listOffers, listSuppliers } from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import {
  optionalCatalogViewer,
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respondCatalog(async () => {
    const db = getDb();
    const viewer = await optionalCatalogViewer();
    const { searchParams } = new URL(request.url);
    const requestedSupplierId =
      searchParams.get("supplierOrganizationId") ?? undefined;
    const productId = searchParams.get("productId") ?? undefined;
    const activeOnly = searchParams.get("activeOnly") === "true";

    const ownCatalog =
      viewer?.isSupplier &&
      (!requestedSupplierId || requestedSupplierId === viewer.organizationId);

    if (ownCatalog) {
      const offers = await withTenant(viewer, "company:read", (tx) =>
        listOffers(tx, { productId, activeOnly }),
      );
      const suppliers = (await listSuppliers(db)).filter(
        (supplier) => supplier.id === viewer.organizationId,
      );
      return NextResponse.json(
        { offers, suppliers },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const publicOnly = !viewer?.isPlatformAdmin;
    const [offers, suppliers] = await Promise.all([
      listOffers(db, {
        supplierOrganizationId: requestedSupplierId,
        productId,
        activeOnly,
        publicOnly,
      }),
      listSuppliers(db, { publicOnly }),
    ]);
    return NextResponse.json(
      { offers, suppliers },
      viewer ? { headers: { "Cache-Control": "no-store" } } : undefined,
    );
  }, request);
}

export async function POST(request: Request) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireSupplierCatalogAccess({
      request,
      correlationId,
    });
    const body = await request.json();
    const supplierOrganizationId = resolveSupplierOrganizationId(
      viewer,
      body?.supplierOrganizationId,
    );
    const offer = await withTenant(viewer, "company:read", (tx) =>
      createOffer(
        tx,
        { ...body, supplierOrganizationId },
        { actorUserId: viewer.userId, availabilitySource: "MANUAL" },
      ),
    );
    if (
      body?.availabilityStatus !== undefined ||
      body?.availabilityQuantity !== undefined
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
          previousStatus: null,
          status: offer.availability.status,
          previousQuantity: null,
          quantity: offer.availability.quantity,
          availabilitySource: offer.availability.source,
        },
      });
    }
    return NextResponse.json({ offer }, { status: 201 });
  }, request);
}
