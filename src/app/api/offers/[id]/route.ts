import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  deleteOffer,
  getOfferById,
  CatalogError,
  toCatalogErrorResponse,
  updateOffer,
  updateOfferSchema,
} from "@/modules/catalog";
import {
  optionalCatalogViewer,
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const viewer = await optionalCatalogViewer();
    let offer;
    if (viewer?.isPlatformAdmin) {
      offer = await getOfferById(getDb(), id);
    } else if (viewer) {
      try {
        offer = await getOfferById(getDb(), id, true);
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
      offer = await getOfferById(getDb(), id, true);
    }
    return NextResponse.json(
      { offer },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { id } = await context.params;
    const viewer = await requireSupplierCatalogAccess();
    const body = await request.json();
    resolveSupplierOrganizationId(viewer, body?.supplierOrganizationId);
    const input = updateOfferSchema.parse(body);
    const offer = await withTenant(viewer, "company:read", (tx) =>
      updateOffer(tx, id, input),
    );
    return NextResponse.json({ offer });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { id } = await context.params;
    const viewer = await requireSupplierCatalogAccess();
    await withTenant(viewer, "company:read", (tx) => deleteOffer(tx, id));
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
