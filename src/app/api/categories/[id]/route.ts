import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  deleteCategory,
  getCategoryById,
  updateCategory,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import { requireCatalogAdmin } from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async () => {
    const { id } = await context.params;
    const category = await getCategoryById(getDb(), id);
    return NextResponse.json({ category });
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
    const category = await updateCategory(getDb(), id, body);
    return NextResponse.json({ category });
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
    await deleteCategory(getDb(), id);
    return NextResponse.json({ deleted: true });
  }, request);
}
