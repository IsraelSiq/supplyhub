import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { CatalogError, createProduct, listProducts } from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import {
  canManageSupplierCatalog,
  requireCatalogViewer,
} from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respondCatalog(async () => {
    const db = getDb();
    const { searchParams } = new URL(request.url);
    const categoryId = searchParams.get("categoryId") ?? undefined;
    const segmentSlug = searchParams.get("segmentSlug") ?? undefined;
    const gtinEan = searchParams.get("gtinEan") ?? undefined;

    const products = await listProducts(db, {
      categoryId,
      segmentSlug,
      gtinEan,
    });
    return NextResponse.json({ products });
  }, request);
}

export async function POST(request: Request) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireCatalogViewer({ request, correlationId });
    if (!viewer.isPlatformAdmin && !canManageSupplierCatalog(viewer)) {
      throw new CatalogError(
        "FORBIDDEN",
        "Apenas fornecedores autorizados ou a administração podem cadastrar produtos.",
        403,
      );
    }
    const body = await request.json();
    const product = await createProduct(getDb(), body);
    return NextResponse.json({ product }, { status: 201 });
  }, request);
}
