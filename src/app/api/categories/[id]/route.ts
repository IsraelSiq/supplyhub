import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  deleteCategory,
  getCategoryById,
  toCatalogErrorResponse,
  updateCategory,
} from "@/modules/catalog";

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
    const { id } = await context.params;
    const body = await request.json();
    const category = await updateCategory(getDb(), id, body);
    return NextResponse.json({ category });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    await deleteCategory(getDb(), id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
