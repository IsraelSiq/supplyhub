import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import { columnMapSchema, reprocessIngestionJob } from "@/modules/ingestion";
import { respondIngestion } from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
const reprocessBodySchema = z.object({
  supplierOrganizationId: z.string().uuid().optional(),
  rowOverrides: z
    .record(
      z.string().regex(/^\d+$/),
      z.record(z.string().trim().min(1).max(120), z.string().max(4000)),
    )
    .optional(),
  columnMap: columnMapSchema.optional(),
});

export const POST = limitRoute(
  "POST /api/offers/import/jobs/[id]/reprocess",
  async function POST(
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
      const jobId = idSchema.parse(id);

      let rawBody: unknown = {};
      const contentType = request.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        rawBody = await request.json();
      }
      const parsed = reprocessBodySchema.parse(rawBody);
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        parsed.supplierOrganizationId ?? "",
      );

      const result = await reprocessIngestionJob(getDb(), {
        supplierOrganizationId,
        actorUserId: viewer.userId,
        jobId,
        rowOverrides: parsed.rowOverrides,
        columnMap: parsed.columnMap,
        correlationId,
      });

      return NextResponse.json(result, { status: 202 });
    }, request);
  },
);
