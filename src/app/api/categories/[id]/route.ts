import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import { assertSameOrigin, getClientIp } from "@/modules/auth-orgs/http";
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
    const admin = await requireCatalogAdmin({ request, correlationId });
    const { id } = await context.params;
    const body = await request.json();
    const category = await updateCategory(getDb(), id, body);
    if (body?.attributeSchema !== undefined) {
      await recordAuditEvent(getDb(), {
        organizationId: admin.organizationId,
        actorUserId: admin.userId,
        action: "catalog.category.attribute_schema_updated",
        entityType: "category",
        entityId: category.id,
        outcome: "SUCCESS",
        source: "ADMIN",
        correlationId,
        ip: getClientIp(request),
        metadata: {
          categorySlug: category.slug,
          checkedProductCount: category.checkedProductCount ?? 0,
          incompatibleProductCount: category.incompatibleProductCount ?? 0,
          incompatibleProductIds: (category.incompatibleProductIds ?? []).slice(
            0,
            50,
          ),
        },
      });
    }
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
