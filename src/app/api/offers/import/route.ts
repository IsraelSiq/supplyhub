import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  CSV_TEMPLATE,
  CatalogError,
  csvImportBodySchema,
  importOffersFromCsv,
  toCatalogErrorResponse,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  return new NextResponse(CSV_TEMPLATE, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition":
        'attachment; filename="catalogo-supplyhub-modelo.csv"',
    },
  });
}

export async function POST(request: Request) {
  try {
    const db = getDb();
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
      const parsed = csvImportBodySchema.parse(await request.json());
      supplierOrganizationId = parsed.supplierOrganizationId;
      csv = parsed.csv;
      dryRun = parsed.dryRun;
    }

    const validated = csvImportBodySchema.parse({
      supplierOrganizationId,
      csv,
      dryRun,
    });

    const report = await importOffersFromCsv(db, validated);
    return NextResponse.json({ report });
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
