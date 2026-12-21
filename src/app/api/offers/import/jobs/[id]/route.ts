import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import {
  getIngestionJobDetail,
  IngestionError,
  type IngestionJobItemRecord,
} from "@/modules/ingestion";
import { respondIngestion } from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
const VALID_ITEM_STATUSES = new Set<IngestionJobItemRecord["status"]>([
  "PENDING",
  "VALID",
  "PUBLISHED",
  "DUPLICATE",
  "SKIPPED",
  "ERROR",
]);

export const GET = limitRoute(
  "GET /api/offers/import/jobs/[id]",
  async function GET(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respondIngestion(async (correlationId) => {
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });
      const { id } = await context.params;
      const jobId = idSchema.parse(id);
      const url = new URL(request.url);
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        url.searchParams.get("supplierOrganizationId") ?? "",
      );
      const rawStatus = url.searchParams.get("status")?.toUpperCase();
      const status =
        rawStatus &&
        VALID_ITEM_STATUSES.has(rawStatus as IngestionJobItemRecord["status"])
          ? (rawStatus as IngestionJobItemRecord["status"])
          : null;
      const limit = Number.parseInt(url.searchParams.get("limit") ?? "200", 10);

      const detail = await withTenant(viewer, "company:read", (tx) =>
        getIngestionJobDetail(tx, supplierOrganizationId, jobId, {
          status,
          limit: Number.isFinite(limit) ? limit : 200,
        }),
      );
      if (!detail) {
        throw new IngestionError(
          "JOB_NOT_FOUND",
          "Job de ingestão não encontrado.",
          404,
        );
      }

      return NextResponse.json(detail);
    }, request);
  },
);
