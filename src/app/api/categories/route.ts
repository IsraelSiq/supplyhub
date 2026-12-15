import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  buildCategoryTree,
  createCategory,
  listCategories,
  listSegments,
  toCatalogErrorResponse,
} from "@/modules/catalog";
import { requireCatalogAdmin } from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { searchParams } = new URL(request.url);
    const segmentId = searchParams.get("segmentId") ?? undefined;
    const segmentSlug = searchParams.get("segmentSlug") ?? undefined;

    const [segments, categories] = await Promise.all([
      listSegments(db),
      listCategories(db, { segmentId, segmentSlug }),
    ]);

    return NextResponse.json({
      segments,
      categories,
      tree: buildCategoryTree(categories),
    });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await requireCatalogAdmin();
    const body = await request.json();
    const category = await createCategory(getDb(), body);
    return NextResponse.json({ category }, { status: 201 });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
