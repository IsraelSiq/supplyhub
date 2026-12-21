import { NextResponse } from "next/server";
import { getDb, type Database } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  deleteProduct,
  getProductById,
  updateProduct,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import { requireCatalogAdmin } from "@/modules/catalog/access";
import {
  listProductMediaStorageIds,
  purgeProductMediaStorageIds,
} from "@/modules/catalog/media";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async () => {
    const { id } = await context.params;
    const product = await getProductById(getDb(), id);
    return NextResponse.json({ product });
  }, request);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    await requireCatalogAdmin({ request, correlationId });
    const { id } = await context.params;
    const body = await request.json();
    const product = await updateProduct(getDb(), id, body);
    return NextResponse.json({ product });
  }, request);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    await requireCatalogAdmin({ request, correlationId });
    const { id } = await context.params;
    await getDb().transaction(async (tx) => {
      const storageIds = await listProductMediaStorageIds(tx, id);
      await deleteProduct(tx as unknown as Database, id);
      await purgeProductMediaStorageIds(tx, storageIds);
    });
    return NextResponse.json({ deleted: true });
  }, request);
}
