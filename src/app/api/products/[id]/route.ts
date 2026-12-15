import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  deleteProduct,
  getProductById,
  toCatalogErrorResponse,
  updateProduct,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const product = await getProductById(getDb(), id);
    return NextResponse.json({ product });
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
    const product = await updateProduct(getDb(), id, body);
    return NextResponse.json({ product });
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
    await deleteProduct(getDb(), id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
