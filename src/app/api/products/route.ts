import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  createProduct,
  listProducts,
  toCatalogErrorResponse,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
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
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const db = getDb();
    const body = await request.json();
    const product = await createProduct(db, body);
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
