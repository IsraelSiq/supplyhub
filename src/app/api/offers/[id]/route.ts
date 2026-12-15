import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  deleteOffer,
  getOfferById,
  toCatalogErrorResponse,
  updateOffer,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const offer = await getOfferById(getDb(), id);
    return NextResponse.json({ offer });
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
    const offer = await updateOffer(getDb(), id, body);
    return NextResponse.json({ offer });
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
    await deleteOffer(getDb(), id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
