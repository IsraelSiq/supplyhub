import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  requireSupplierCatalogAccess,
  resolveSupplierOrganizationId,
} from "@/modules/catalog/access";
import {
  CSV_MAX_BYTES,
  CSV_MIME,
  enqueueCatalogIngestionJob,
  IngestionError,
  listIngestionJobs,
  upsertImportMapping,
  XLSX_MAX_BYTES,
  XLSX_MIME,
  type IngestionSourceType,
} from "@/modules/ingestion";
import {
  parseColumnMapField,
  respondIngestion,
} from "@/modules/ingestion/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const ALLOWED_XLSX_MIMES = new Set(["", XLSX_MIME, "application/octet-stream"]);
const ALLOWED_CSV_MIMES = new Set([
  "",
  CSV_MIME,
  "text/plain",
  "application/csv",
  "application/vnd.ms-excel",
  "application/octet-stream",
]);

export const GET = limitRoute(
  "GET /api/offers/import/jobs",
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
      const limit = Number.parseInt(url.searchParams.get("limit") ?? "20", 10);

      const jobs = await withTenant(viewer, "company:read", (tx) =>
        listIngestionJobs(
          tx,
          supplierOrganizationId,
          Number.isFinite(limit) ? limit : 20,
        ),
      );
      return NextResponse.json({ jobs });
    }, request);
  },
);

export const POST = limitRoute(
  "POST /api/offers/import/jobs",
  async function POST(request: Request) {
    return respondIngestion(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireSupplierCatalogAccess({
        request,
        correlationId,
      });

      const contentType = request.headers.get("content-type") ?? "";
      let supplierOrganizationId = "";
      let sourceType: IngestionSourceType;
      let filename = "catalogo.csv";
      let bytes: Uint8Array;
      let sheetName: string | null = null;
      let mappingId: string | null = null;
      let columnMap: Record<string, string> | undefined;
      let saveMappingName: string | null = null;
      let idempotencyKey: string | null = null;
      let allowDuplicate = false;

      const contentLength = Number(request.headers.get("content-length") ?? "");
      const maxRequestBytes =
        Math.max(XLSX_MAX_BYTES, CSV_MAX_BYTES) + 256 * 1024;
      if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
        throw new IngestionError(
          "FILE_TOO_LARGE",
          `O arquivo excede o limite máximo de ${Math.round(Math.max(XLSX_MAX_BYTES, CSV_MAX_BYTES) / (1024 * 1024))} MB.`,
          413,
        );
      }

      if (contentType.includes("multipart/form-data")) {
        const formData = await request.formData();
        supplierOrganizationId = resolveSupplierOrganizationId(
          viewer,
          String(formData.get("supplierOrganizationId") ?? ""),
        );
        sheetName = String(formData.get("sheetName") ?? "").trim() || null;
        mappingId = String(formData.get("mappingId") ?? "").trim() || null;
        columnMap = parseColumnMapField(formData.get("columnMap"));
        saveMappingName =
          String(formData.get("saveMappingName") ?? "").trim() || null;
        idempotencyKey =
          String(formData.get("idempotencyKey") ?? "").trim() || null;
        allowDuplicate =
          String(formData.get("allowDuplicate") ?? "false").toLowerCase() ===
          "true";

        const file = formData.get("file");
        const rawCsv = formData.get("csv");

        if (file && typeof file !== "string") {
          filename = file.name || "catalogo";
          const lower = filename.toLowerCase();
          if (lower.endsWith(".xlsx")) {
            if (file.type && !ALLOWED_XLSX_MIMES.has(file.type)) {
              throw new IngestionError(
                "INVALID_MIME",
                "Tipo MIME inválido para arquivo XLSX.",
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
            sourceType = "XLSX";
          } else if (lower.endsWith(".csv")) {
            if (file.type && !ALLOWED_CSV_MIMES.has(file.type)) {
              throw new IngestionError(
                "INVALID_MIME",
                "Tipo MIME inválido para arquivo CSV.",
                415,
              );
            }
            if (file.size > CSV_MAX_BYTES) {
              throw new IngestionError(
                "CSV_TOO_LARGE",
                `Arquivo CSV excede o limite máximo de ${Math.round(CSV_MAX_BYTES / (1024 * 1024))} MB.`,
                413,
              );
            }
            sourceType = "CSV";
          } else {
            throw new IngestionError(
              "UNSUPPORTED_EXTENSION",
              "Envie um arquivo .xlsx ou .csv.",
              415,
            );
          }
          bytes = new Uint8Array(await file.arrayBuffer());
        } else if (typeof rawCsv === "string" && rawCsv.trim().length > 0) {
          sourceType = "CSV";
          filename = "catalogo.csv";
          bytes = new TextEncoder().encode(rawCsv);
        } else {
          throw new IngestionError(
            "MISSING_FILE",
            "Envie um arquivo .xlsx/.csv no campo 'file' ou texto CSV no campo 'csv'.",
            400,
          );
        }
      } else {
        const body = (await request.json()) as Record<string, unknown>;
        supplierOrganizationId = resolveSupplierOrganizationId(
          viewer,
          typeof body.supplierOrganizationId === "string"
            ? body.supplierOrganizationId
            : "",
        );
        if (typeof body.csv !== "string" || body.csv.trim().length === 0) {
          throw new IngestionError(
            "MISSING_CSV",
            "Envie o campo 'csv' ou use multipart/form-data com um arquivo .xlsx/.csv.",
            400,
          );
        }
        sourceType = "CSV";
        filename =
          typeof body.filename === "string" && body.filename.trim()
            ? body.filename.trim()
            : "catalogo.csv";
        bytes = new TextEncoder().encode(body.csv);
        columnMap = parseColumnMapField(body.columnMap);
        mappingId =
          typeof body.mappingId === "string" && body.mappingId.trim()
            ? body.mappingId.trim()
            : null;
        idempotencyKey =
          typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim()
            : null;
        allowDuplicate = body.allowDuplicate === true;
      }

      if (saveMappingName && columnMap && Object.keys(columnMap).length > 0) {
        const saved = await withTenant(viewer, "company:read", (tx) =>
          upsertImportMapping(tx, {
            supplierOrganizationId,
            actorUserId: viewer.userId,
            input: {
              name: saveMappingName!,
              sourceType,
              sheetName,
              columnMap: columnMap!,
              isDefault: false,
            },
          }),
        );
        mappingId = saved.id;
      }

      const result = await enqueueCatalogIngestionJob(getDb(), {
        supplierOrganizationId,
        actorUserId: viewer.userId,
        sourceType,
        filename,
        bytes,
        sheetName,
        mappingId,
        columnMap,
        idempotencyKey,
        allowDuplicate,
        correlationId,
      });

      return NextResponse.json(result, {
        status: result.deduplicated ? 200 : 202,
      });
    }, request);
  },
);
