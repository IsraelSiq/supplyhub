import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  buildCategoryTree,
  createCategory,
  listCategories,
  listSegments,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import { requireCatalogAdmin } from "@/modules/catalog/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respondCatalog(async () => {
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
  }, request);
}

export async function POST(request: Request) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    await requireCatalogAdmin({ request, correlationId });
    const body = await request.json();
    const category = await createCategory(getDb(), body);
    return NextResponse.json({ category }, { status: 201 });
  }, request);
}
