import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { requireCatalogAdmin } from "@/modules/catalog/access";
import { CatalogError } from "@/modules/catalog/errors";
import { respondCatalog } from "@/modules/catalog/http";
import { moderateProductMedia } from "@/modules/catalog/media";
import { limitRoute } from "@/modules/platform/rate-limit";
import { magicIp } from "@/modules/rfq/http";

export const dynamic = "force-dynamic";

export const PATCH = limitRoute(
  "PATCH /api/admin/product-media/[id]",
  async (request: Request, context: { params: Promise<{ id: string }> }) =>
    respondCatalog(async (correlationId) => {
      assertSameOrigin(request);
      const admin = await requireCatalogAdmin({ request, correlationId });
      const { id } = await context.params;
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new CatalogError("VALIDATION_ERROR", "Corpo JSON inválido.", 400);
      }
      const media = await moderateProductMedia(
        getDb(),
        admin,
        id,
        body as Parameters<typeof moderateProductMedia>[3],
        { correlationId, ip: magicIp(request.headers) },
      );
      return NextResponse.json(
        { media },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }, request),
);
