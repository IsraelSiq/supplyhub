import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  CSV_TEMPLATE,
  CatalogError,
  csvImportBodySchema,
  importOffersFromCsv,
} from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

export const GET = limitRoute(
  "GET /api/offers/import",
  async function GET(request: Request) {
    return respondCatalog(
      async () =>
        new NextResponse(CSV_TEMPLATE, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition":
              'attachment; filename="catalogo-supplyhub-modelo.csv"',
          },
        }),
      request,
    );
  },
);

export const POST = limitRoute(
  "POST /api/offers/import",
  async function POST(request: Request) {
    return respondCatalog(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });
      const contentType = request.headers.get("content-type") ?? "";
      let supplierOrganizationId = "";
      let csv = "";
      let dryRun = false;

      if (contentType.includes("multipart/form-data")) {
        const formData = await request.formData();
        supplierOrganizationId = String(
          formData.get("supplierOrganizationId") ?? "",
        );
        dryRun =
          String(formData.get("dryRun") ?? "false").toLowerCase() === "true";

        const file = formData.get("file");
        const rawCsv = formData.get("csv");
        if (file && typeof file !== "string") {
          csv = await file.text();
        } else if (typeof rawCsv === "string") {
          csv = rawCsv;
        } else {
          throw new CatalogError(
            "MISSING_CSV",
            "Envie um arquivo CSV no campo 'file' ou texto no campo 'csv'.",
            400,
          );
        }
      } else {
        const parsed = csvImportBodySchema
          .partial({ supplierOrganizationId: true })
          .parse(await request.json());
        supplierOrganizationId = parsed.supplierOrganizationId ?? "";
        csv = parsed.csv;
        dryRun = parsed.dryRun;
      }

      const validated = csvImportBodySchema.parse({
        supplierOrganizationId: resolveSupplierOrganizationId(
          viewer,
          supplierOrganizationId,
        ),
        csv,
        dryRun,
      });

      const report = await withTenant(viewer, "company:read", (tx) =>
        importOffersFromCsv(tx, { ...validated, actorUserId: viewer.userId }),
      );
      return NextResponse.json({ report });
    }, request);
  },
);
