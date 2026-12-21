import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import {
  IngestionError,
  previewCatalogImport,
  XLSX_MAX_BYTES,
  XLSX_MIME,
} from "@/modules/ingestion";
import {
  parseColumnMapField,
  respondIngestion,
} from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const ALLOWED_XLSX_CLIENT_MIMES = new Set([
  "",
  XLSX_MIME,
  "application/octet-stream",
]);

export const POST = limitRoute(
  "POST /api/offers/import/xlsx/preview",
  async function POST(request: Request) {
    return respondIngestion(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });

      const contentType = request.headers.get("content-type") ?? "";
      if (!contentType.includes("multipart/form-data")) {
        throw new IngestionError(
          "INVALID_CONTENT_TYPE",
          "Envie o arquivo XLSX usando multipart/form-data no campo 'file'.",
          415,
        );
      }

      const contentLength = Number(request.headers.get("content-length") ?? "");
      if (
        Number.isFinite(contentLength) &&
        contentLength > XLSX_MAX_BYTES + 256 * 1024
      ) {
        throw new IngestionError(
          "FILE_TOO_LARGE",
          `O arquivo XLSX excede o limite máximo de ${Math.round(XLSX_MAX_BYTES / (1024 * 1024))} MB.`,
          413,
        );
      }

      const formData = await request.formData();
      const file = formData.get("file");
      if (!file || typeof file === "string") {
        throw new IngestionError(
          "MISSING_FILE",
          "Envie um arquivo XLSX no campo 'file'.",
          400,
        );
      }
      if (!file.name.toLowerCase().endsWith(".xlsx")) {
        throw new IngestionError(
          "INVALID_EXTENSION",
          "Apenas arquivos com extensão .xlsx são aceitos nesta rota.",
          415,
        );
      }
      if (file.type && !ALLOWED_XLSX_CLIENT_MIMES.has(file.type)) {
        throw new IngestionError(
          "INVALID_MIME",
          "Tipo MIME inválido para planilha XLSX.",
          415,
        );
      }
      if (file.size > XLSX_MAX_BYTES) {
        throw new IngestionError(
          "XLSX_TOO_LARGE",
          `Arquivo XLSX excede o limite máximo de ${Math.round(XLSX_MAX_BYTES / (1024 * 1024))} MB.`,
          413,
        );
      }

      const supplierOrganizationId = resolveSupplierOrganizationId(
        viewer,
        String(formData.get("supplierOrganizationId") ?? ""),
      );
      const sheetName = String(formData.get("sheetName") ?? "").trim() || null;
      const mappingId = String(formData.get("mappingId") ?? "").trim() || null;
      const columnMap = parseColumnMapField(formData.get("columnMap"));
      const bytes = new Uint8Array(await file.arrayBuffer());

      const preview = await withTenant(viewer, "company:read", (tx) =>
        previewCatalogImport(tx, {
          supplierOrganizationId,
          sourceType: "XLSX",
          bytes,
          sheetName,
          mappingId,
          columnMap,
        }),
      );

      return NextResponse.json({ preview });
    }, request);
  },
);
