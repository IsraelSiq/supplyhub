import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { requireCatalogViewer } from "@/modules/catalog/access";
import { CatalogError } from "@/modules/catalog/errors";
import { respondCatalog } from "@/modules/catalog/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  getProductPriceHistory,
  priceHistoryQuerySchema,
} from "@/modules/price-history";

export const dynamic = "force-dynamic";

export const GET = limitRoute(
  "GET /api/products/[id]/price-history",
  async (request: Request, context: { params: Promise<{ id: string }> }) =>
    respondCatalog(async (correlationId) => {
      const viewer = await requireCatalogViewer({ request, correlationId });
      const { id } = await context.params;
      const url = new URL(request.url);
      const parsed = priceHistoryQuerySchema.safeParse({
        source: url.searchParams.get("source") ?? undefined,
        includeExpired: url.searchParams.get("includeExpired") ?? undefined,
        days: url.searchParams.get("days") ?? undefined,
        limit: url.searchParams.get("limit") ?? undefined,
      });
      if (!parsed.success) {
        throw new CatalogError(
          "VALIDATION_ERROR",
          "Parâmetros de consulta do histórico de preços inválidos.",
          400,
          parsed.error.flatten(),
        );
      }

      const history = await getProductPriceHistory(getDb(), {
        productId: id,
        viewer,
        source: parsed.data.source,
        includeExpired: parsed.data.includeExpired,
        days: parsed.data.days,
        limit: parsed.data.limit,
      });

      return NextResponse.json(history, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }, request),
);
