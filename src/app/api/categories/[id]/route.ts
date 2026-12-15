import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  deleteCategory,
  getCategoryById,
  toCatalogErrorResponse,
  updateCategory,
} from "@/modules/catalog";
import { requireCatalogAdmin } from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const category = await getCategoryById(getDb(), id);
    return NextResponse.json({ category });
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
    await requireCatalogAdmin();
    const { id } = await context.params;
    const body = await request.json();
    const category = await updateCategory(getDb(), id, body);
    return NextResponse.json({ category });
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
    await requireCatalogAdmin();
    const { id } = await context.params;
    await deleteCategory(getDb(), id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
