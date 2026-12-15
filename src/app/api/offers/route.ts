import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  createOffer,
  listOffers,
  listSuppliers,
  toCatalogErrorResponse,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { searchParams } = new URL(request.url);
    const supplierOrganizationId =
      searchParams.get("supplierOrganizationId") ?? undefined;
    const productId = searchParams.get("productId") ?? undefined;
    const activeOnly = searchParams.get("activeOnly") === "true";

    const [offers, suppliers] = await Promise.all([
      listOffers(db, { supplierOrganizationId, productId, activeOnly }),
      listSuppliers(db),
    ]);
    return NextResponse.json({ offers, suppliers });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const db = getDb();
    const body = await request.json();
    const offer = await createOffer(db, body);
    return NextResponse.json({ offer }, { status: 201 });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
