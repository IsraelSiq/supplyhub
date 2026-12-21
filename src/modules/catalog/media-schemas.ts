import { z } from "zod";
import { MAX_PG_INT32 } from "./schemas";

function isIpAddress(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (bare.includes(":")) return true;
  if (/^(?:\d+|0x[0-9a-f]+)(?:\.(?:\d+|0x[0-9a-f]+))*$/i.test(bare)) {
    return true;
  }
  return false;
}

export const PRODUCT_MEDIA_SCOPES = ["GLOBAL", "TENANT"] as const;
export type ProductMediaScope = (typeof PRODUCT_MEDIA_SCOPES)[number];

export const PRODUCT_MEDIA_SOURCE_TYPES = ["UPLOAD", "AUTHORIZED_URL"] as const;
export type ProductMediaSourceType =
  (typeof PRODUCT_MEDIA_SOURCE_TYPES)[number];

export const PRODUCT_MEDIA_REVIEW_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "REMOVED",
] as const;
export type ProductMediaReviewStatus =
  (typeof PRODUCT_MEDIA_REVIEW_STATUSES)[number];

export const PRODUCT_MEDIA_MIMES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
] as const;
export type ProductMediaMime = (typeof PRODUCT_MEDIA_MIMES)[number];

export const PRODUCT_MEDIA_REVIEW_STATUS_LABELS: Record<
  ProductMediaReviewStatus,
  string
> = {
  PENDING: "Em revisão",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  REMOVED: "Removida",
};

export const PRODUCT_MEDIA_SCOPE_LABELS: Record<ProductMediaScope, string> = {
  GLOBAL: "Global (catálogo)",
  TENANT: "Empresa (tenant)",
};

export const DEFAULT_AUTHORIZED_MEDIA_HOSTS = [
  "cdn.supplyhub.com.br",
  "media.supplyhub.com.br",
  "assets.supplyhub.com.br",
] as const;

export function getAuthorizedMediaHosts(
  envValue: string | undefined = process.env.PRODUCT_MEDIA_ALLOWED_HOSTS,
): string[] {
  const raw = envValue?.trim();
  const candidates = raw
    ? raw.split(",")
    : Array.from(DEFAULT_AUTHORIZED_MEDIA_HOSTS);
  return candidates
    .map((host) =>
      host
        .trim()
        .toLowerCase()
        .replace(/^\.+|\.+$/g, ""),
    )
    .filter(
      (host) => host.length > 0 && !isIpAddress(host) && host.includes("."),
    );
}

export function isAuthorizedMediaHost(
  hostname: string,
  allowedHosts: readonly string[],
): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!normalized || isIpAddress(normalized)) return false;
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal")
  ) {
    return false;
  }
  return allowedHosts.some(
    (allowed) => normalized === allowed || normalized.endsWith(`.${allowed}`),
  );
}

export function validateAuthorizedMediaUrl(
  rawUrl: string,
  allowedHosts: readonly string[] = getAuthorizedMediaHosts(),
): { ok: true; normalizedUrl: string } | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      message: "Informe uma URL válida (até 2048 caracteres).",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: "URL de mídia inválida." };
  }
  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      message: "Apenas URLs HTTPS de fontes autorizadas são aceitas.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      message: "URLs de mídia não podem conter credenciais embutidas.",
    };
  }
  if (parsed.port && parsed.port !== "443") {
    return {
      ok: false,
      message: "URLs de mídia devem usar a porta HTTPS padrão.",
    };
  }
  if (!isAuthorizedMediaHost(parsed.hostname, allowedHosts)) {
    return {
      ok: false,
      message:
        "Domínio da URL não está na lista de fontes autorizadas de mídia.",
    };
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

const nonEmptyTrimmedText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(2, `${label} deve ter pelo menos 2 caracteres.`)
    .max(max, `${label} deve ter no máximo ${max} caracteres.`);

const sortOrderSchema = z
  .number()
  .int("Ordem deve ser um número inteiro.")
  .min(0, "Ordem não pode ser negativa.")
  .max(MAX_PG_INT32, "Ordem excede o limite suportado.");

export const uploadProductMediaMetadataSchema = z.object({
  altText: nonEmptyTrimmedText("Texto alternativo", 300),
  provenance: nonEmptyTrimmedText("Origem/proveniência", 240),
  license: nonEmptyTrimmedText("Licença", 240),
  sortOrder: sortOrderSchema.default(0),
  scope: z.enum(PRODUCT_MEDIA_SCOPES).optional(),
});

export const attachProductMediaUrlSchema = z.object({
  externalUrl: z.string().trim().min(1, "Informe a URL da mídia.").max(2048),
  mime: z.enum(PRODUCT_MEDIA_MIMES, {
    error: "Tipo de mídia não permitido (use PNG, JPG, WEBP ou PDF).",
  }),
  altText: nonEmptyTrimmedText("Texto alternativo", 300),
  provenance: nonEmptyTrimmedText("Origem/proveniência", 240),
  license: nonEmptyTrimmedText("Licença", 240),
  sortOrder: sortOrderSchema.default(0),
  scope: z.enum(PRODUCT_MEDIA_SCOPES).optional(),
});

export const updateProductMediaSchema = z
  .object({
    altText: nonEmptyTrimmedText("Texto alternativo", 300).optional(),
    provenance: nonEmptyTrimmedText("Origem/proveniência", 240).optional(),
    license: nonEmptyTrimmedText("Licença", 240).optional(),
    sortOrder: sortOrderSchema.optional(),
  })
  .refine(
    (data) =>
      data.altText !== undefined ||
      data.provenance !== undefined ||
      data.license !== undefined ||
      data.sortOrder !== undefined,
    { message: "Informe ao menos um campo para atualizar." },
  );

export const moderateProductMediaSchema = z
  .object({
    reviewStatus: z.enum(PRODUCT_MEDIA_REVIEW_STATUSES),
    scope: z.enum(PRODUCT_MEDIA_SCOPES).optional(),
    reviewNote: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.reviewStatus === "REJECTED" || data.reviewStatus === "REMOVED") &&
      (!data.reviewNote || data.reviewNote.trim().length < 3)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["reviewNote"],
        message:
          "Informe o motivo da rejeição ou remoção (mínimo de 3 caracteres).",
      });
    }
  });

export type UploadProductMediaMetadataInput = z.input<
  typeof uploadProductMediaMetadataSchema
>;
export type AttachProductMediaUrlInput = z.input<
  typeof attachProductMediaUrlSchema
>;
export type UpdateProductMediaInput = z.input<typeof updateProductMediaSchema>;
export type ModerateProductMediaInput = z.input<
  typeof moderateProductMediaSchema
>;
