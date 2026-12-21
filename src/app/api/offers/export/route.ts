import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  exportSupplierCatalogCsv,
  listOffers,
  PRICE_MODES,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import {
  requireSupplierCatalogReadAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const exportQuerySchema = z.object({
  productId: z.string().uuid("productId deve ser um UUID válido").optional(),
  priceMode: z.enum(PRICE_MODES).optional(),
});

export const GET = limitRoute(
  "GET /api/offers/export",
  async function GET(request: Request) {
    return respondCatalog(async (correlationId) => {
      const viewer = await requireSupplierCatalogReadAccess({
        request,
        correlationId,
      });
      const { searchParams } = new URL(request.url);
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        searchParams.get("supplierOrganizationId"),
      );
      const filters = exportQuerySchema.parse({
        productId: searchParams.get("productId") ?? undefined,
        priceMode: searchParams.get("priceMode") ?? undefined,
      });
      const activeOnly = searchParams.get("activeOnly") === "true";

      const offers = await withTenant(viewer, "company:read", (tx) =>
        listOffers(tx, {
          supplierOrganizationId,
          productId: filters.productId,
          priceMode: filters.priceMode,
          activeOnly,
        }),
      );
      const csv = exportSupplierCatalogCsv(offers);

      return new NextResponse(`\uFEFF${csv}`, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="catalogo-fornecedor-supplyhub.csv"',
          "Cache-Control": "no-store",
        },
      });
    }, request);
  },
);
