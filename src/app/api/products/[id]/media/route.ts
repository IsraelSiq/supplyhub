import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { assertSameOrigin } from "@/modules/auth-orgs/http";
import { requireCatalogViewer } from "@/modules/catalog/access";
import { CatalogError } from "@/modules/catalog/errors";
import { respondCatalog } from "@/modules/catalog/http";
import {
  attachAuthorizedProductMediaUrl,
  canUploadProductMedia,
  listProductMediaForViewer,
  uploadProductMedia,
} from "@/modules/catalog/media";
import type { ProductMediaScope } from "@/modules/catalog/media-schemas";
import { limitRoute } from "@/modules/platform/rate-limit";
import { magicIp } from "@/modules/rfq/http";
import { getConfiguredStorageMaxBytes } from "@/modules/storage";

export const dynamic = "force-dynamic";

const MULTIPART_OVERHEAD_BYTES = 256 * 1024;

function parseFormString(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function parseFormSortOrder(value: FormDataEntryValue | null): number {
  if (typeof value !== "string" || value.trim() === "") return 0;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed)) {
    throw new CatalogError(
      "VALIDATION_ERROR",
      "Ordem deve ser um número inteiro.",
      400,
    );
  }
  return parsed;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respondCatalog(async (correlationId) => {
    const viewer = await requireCatalogViewer({ request, correlationId });
    const { id } = await context.params;
    const items = await listProductMediaForViewer(getDb(), id, viewer);
    return NextResponse.json(
      { items },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }, request);
}

export const POST = limitRoute(
  "POST /api/products/[id]/media",
  async (request: Request, context: { params: Promise<{ id: string }> }) =>
    respondCatalog(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireCatalogViewer({ request, correlationId });
      if (!canUploadProductMedia(viewer)) {
        throw new CatalogError(
          "FORBIDDEN",
          "Apenas fornecedores autorizados ou administradores podem enviar mídia de produto.",
          403,
        );
      }
      const { id } = await context.params;
      const contentType = request.headers.get("content-type") ?? "";
      const audit = { correlationId, ip: magicIp(request.headers) };

      if (contentType.toLowerCase().includes("multipart/form-data")) {
        const contentLength = Number(request.headers.get("content-length"));
        const maxBytes = getConfiguredStorageMaxBytes();
        if (
          Number.isFinite(contentLength) &&
          contentLength > maxBytes + MULTIPART_OVERHEAD_BYTES
        ) {
          throw new CatalogError(
            "PAYLOAD_TOO_LARGE",
            "Arquivo excede o limite de tamanho permitido.",
            413,
          );
        }
        const formData = await request.formData();
        const file = formData.get("file");
        if (!(file instanceof File)) {
          throw new CatalogError(
            "VALIDATION_ERROR",
            "Envie um arquivo válido no campo 'file'.",
            400,
          );
        }
        const rawScope = parseFormString(formData.get("scope")).trim();
        const media = await uploadProductMedia(
          getDb(),
          viewer,
          id,
          file,
          {
            altText: parseFormString(formData.get("altText")),
            provenance: parseFormString(formData.get("provenance")),
            license: parseFormString(formData.get("license")),
            sortOrder: parseFormSortOrder(formData.get("sortOrder")),
            ...(rawScope ? { scope: rawScope as ProductMediaScope } : {}),
          },
          audit,
        );
        return NextResponse.json(
          { media },
          { status: 201, headers: { "Cache-Control": "private, no-store" } },
        );
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new CatalogError("VALIDATION_ERROR", "Corpo JSON inválido.", 400);
      }
      const media = await attachAuthorizedProductMediaUrl(
        getDb(),
        viewer,
        id,
        body as Parameters<typeof attachAuthorizedProductMediaUrl>[3],
        audit,
      );
      return NextResponse.json(
        { media },
        { status: 201, headers: { "Cache-Control": "private, no-store" } },
      );
    }, request),
);
