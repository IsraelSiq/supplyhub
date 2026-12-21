import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { requireCatalogViewer } from "@/modules/catalog/access";
import { CatalogError } from "@/modules/catalog/errors";
import { respondCatalog } from "@/modules/catalog/http";
import {
  deleteProductMedia,
  updateProductMedia,
} from "@/modules/catalog/media";
import { magicIp } from "@/modules/rfq/http";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; mediaId: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireCatalogViewer({ request, correlationId });
    const { id, mediaId } = await context.params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new CatalogError("VALIDATION_ERROR", "Corpo JSON inválido.", 400);
    }
    const media = await updateProductMedia(
      getDb(),
      viewer,
      id,
      mediaId,
      body as Parameters<typeof updateProductMedia>[4],
      { correlationId, ip: magicIp(request.headers) },
    );
    return NextResponse.json(
      { media },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }, request);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; mediaId: string }> },
) {
  return respondCatalog(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireCatalogViewer({ request, correlationId });
    const { id, mediaId } = await context.params;
    await deleteProductMedia(getDb(), viewer, id, mediaId, {
      correlationId,
      ip: magicIp(request.headers),
    });
    return NextResponse.json(
      { deleted: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }, request);
}
