import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  createOffer,
  listOffers,
  listSuppliers,
  toCatalogErrorResponse,
} from "@/modules/catalog";
import {
  optionalCatalogViewer,
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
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

    const [offers, suppliers] = await Promise.all([
      listOffers(db, {
        supplierOrganizationId: requestedSupplierId,
        productId,
        activeOnly: viewer?.isPlatformAdmin ? activeOnly : true,
      }),
      listSuppliers(db),
    ]);
    return NextResponse.json(
      { offers, suppliers },
      viewer ? { headers: { "Cache-Control": "no-store" } } : undefined,
    );
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const viewer = await requireSupplierCatalogAccess({ request });
    const body = await request.json();
    const supplierOrganizationId = resolveSupplierOrganizationId(
      viewer,
      body?.supplierOrganizationId,
    );
    const offer = await withTenant(viewer, "company:read", (tx) =>
      createOffer(tx, { ...body, supplierOrganizationId }),
    );
    return NextResponse.json({ offer }, { status: 201 });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
