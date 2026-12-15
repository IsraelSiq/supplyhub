import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  deleteOffer,
  getOfferById,
  toCatalogErrorResponse,
  updateOffer,
} from "@/modules/catalog";
import {
  offerNotFound,
  optionalCatalogViewer,
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

async function getOwnOffer(id: string) {
  const viewer = await requireSupplierCatalogAccess();
  const offer = await getOfferById(getDb(), id);
  if (offer.supplierOrganizationId !== viewer.organizationId) {
    throw offerNotFound();
  }
  return { viewer, offer };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const offer = await getOfferById(getDb(), id);
    if (!offer.isActive) {
      const viewer = await optionalCatalogViewer();
      if (
        !viewer?.isPlatformAdmin &&
        viewer?.organizationId !== offer.supplierOrganizationId
      ) {
        throw offerNotFound();
      }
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
    const { viewer } = await getOwnOffer(id);
    const body = await request.json();
    resolveSupplierOrganizationId(viewer, body?.supplierOrganizationId);
    const offer = await updateOffer(getDb(), id, body);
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
    await getOwnOffer(id);
    await deleteOffer(getDb(), id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
