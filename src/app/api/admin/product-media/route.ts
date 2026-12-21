import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { requireCatalogAdmin } from "@/modules/catalog/access";
import { CatalogError } from "@/modules/catalog/errors";
import { respondCatalog } from "@/modules/catalog/http";
import { listProductMediaForAdmin } from "@/modules/catalog/media";
import {
  PRODUCT_MEDIA_REVIEW_STATUSES,
  PRODUCT_MEDIA_SCOPES,
  type ProductMediaReviewStatus,
  type ProductMediaScope,
} from "@/modules/catalog/media-schemas";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return respondCatalog(async (correlationId) => {
    await requireCatalogAdmin({ request, correlationId });
    const params = new URL(request.url).searchParams;
    const rawStatus = params.get("reviewStatus");
    const rawScope = params.get("scope");
    const productId = params.get("productId") || undefined;

    let reviewStatus: ProductMediaReviewStatus | undefined;
    if (rawStatus) {
      if (
        !PRODUCT_MEDIA_REVIEW_STATUSES.includes(
          rawStatus as ProductMediaReviewStatus,
        )
      ) {
        throw new CatalogError(
          "VALIDATION_ERROR",
          "Status de revisão inválido.",
          400,
        );
      }
      reviewStatus = rawStatus as ProductMediaReviewStatus;
    }

    let scope: ProductMediaScope | undefined;
    if (rawScope) {
      if (!PRODUCT_MEDIA_SCOPES.includes(rawScope as ProductMediaScope)) {
        throw new CatalogError("VALIDATION_ERROR", "Escopo inválido.", 400);
      }
      scope = rawScope as ProductMediaScope;
    }

    const items = await listProductMediaForAdmin(getDb(), {
      reviewStatus,
      scope,
      productId,
    });
    return NextResponse.json(
      { items },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }, request);
}
