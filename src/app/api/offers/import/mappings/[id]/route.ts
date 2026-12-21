import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import { deleteImportMapping, IngestionError } from "@/modules/ingestion";
import { respondIngestion } from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export const DELETE = limitRoute(
  "DELETE /api/offers/import/mappings/[id]",
  async function DELETE(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respondIngestion(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });
      const { id } = await context.params;
      const mappingId = idSchema.parse(id);
      const url = new URL(request.url);
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        url.searchParams.get("supplierOrganizationId") ?? "",
      );

      const deleted = await withTenant(viewer, "company:read", (tx) =>
        deleteImportMapping(tx, supplierOrganizationId, mappingId),
      );
      if (!deleted) {
        throw new IngestionError(
          "MAPPING_NOT_FOUND",
          "Mapeamento de colunas não encontrado.",
          404,
        );
      }
      return NextResponse.json({ deleted: true });
    }, request);
  },
);
