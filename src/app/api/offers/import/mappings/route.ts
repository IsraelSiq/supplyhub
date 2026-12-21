import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import {
  listImportMappings,
  saveImportMappingSchema,
  upsertImportMapping,
} from "@/modules/ingestion";
import { respondIngestion } from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

export const GET = limitRoute(
  "GET /api/offers/import/mappings",
  async function GET(request: Request) {
    return respondIngestion(async (correlationId) => {
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });
      const url = new URL(request.url);
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        url.searchParams.get("supplierOrganizationId") ?? "",
      );
      const sourceTypeRaw = url.searchParams.get("sourceType")?.toUpperCase();
      const sourceType =
        sourceTypeRaw === "CSV" || sourceTypeRaw === "XLSX"
          ? sourceTypeRaw
          : undefined;

      const mappings = await withTenant(viewer, "company:read", (tx) =>
        listImportMappings(tx, supplierOrganizationId, sourceType),
      );
      return NextResponse.json({ mappings });
    }, request);
  },
);

export const POST = limitRoute(
  "POST /api/offers/import/mappings",
  async function POST(request: Request) {
    return respondIngestion(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });
      const body = (await request.json()) as Record<string, unknown>;
      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        typeof body.supplierOrganizationId === "string"
          ? body.supplierOrganizationId
          : "",
      );
      const input = saveImportMappingSchema.parse(body);

      const mapping = await withTenant(viewer, "company:read", (tx) =>
        upsertImportMapping(tx, {
          supplierOrganizationId,
          actorUserId: viewer.userId,
          input,
        }),
      );
      return NextResponse.json({ mapping }, { status: 201 });
    }, request);
  },
);
