import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { catalogImportMappings } from "@/db/schema/ingestion";
import type { Transaction } from "@/modules/auth-orgs/session";
import {
  CATALOG_IMPORT_TARGET_FIELDS,
  normalizeCatalogImportHeader,
} from "@/modules/catalog/csv-import";

const TARGET_FIELD_SET = new Set<string>(CATALOG_IMPORT_TARGET_FIELDS);
const ATTR_FIELD_RE = /^attr\.[a-zA-Z][a-zA-Z0-9_]*$/;

export function isValidTargetField(field: string): boolean {
  return TARGET_FIELD_SET.has(field) || ATTR_FIELD_RE.test(field);
}

export const columnMapSchema = z.record(
  z.string().trim().min(1).max(120),
  z
    .string()
    .trim()
    .max(120)
    .refine(
      (val) => val === "" || isValidTargetField(val),
      "Campo de destino inválido no mapeamento de colunas.",
    ),
);

export const saveImportMappingSchema = z.object({
  name: z.string().trim().min(2).max(120),
  sourceType: z.enum(["CSV", "XLSX"]).default("XLSX"),
  sheetName: z.string().trim().max(120).nullable().optional(),
  columnMap: columnMapSchema,
  isDefault: z.boolean().optional().default(false),
});

export type SaveImportMappingInput = z.infer<typeof saveImportMappingSchema>;

export function suggestColumnMap(headers: string[]): Record<string, string> {
  const suggested: Record<string, string> = {};
  const usedTargets = new Set<string>();
  for (const rawHeader of headers) {
    const trimmed = rawHeader.trim();
    if (!trimmed) continue;
    const normalized = normalizeCatalogImportHeader(trimmed);
    if (isValidTargetField(normalized) && !usedTargets.has(normalized)) {
      suggested[trimmed] = normalized;
      usedTargets.add(normalized);
    }
  }
  return suggested;
}

export function resolveAndValidateColumnMap(
  rawHeaders: string[],
  columnMap?: Record<string, string> | null,
): {
  effectiveHeaders: string[];
  appliedColumnMap: Record<string, string>;
  errors: string[];
} {
  const errors: string[] = [];
  const trimmedHeaders = rawHeaders.map((h) => h.trim());
  const headerSet = new Set(trimmedHeaders.filter(Boolean));
  const explicitEntries = Object.entries(columnMap ?? {}).filter(
    ([src, target]) => src.trim().length > 0 && target.trim().length > 0,
  );

  if (explicitEntries.length === 0) {
    const autoMap = suggestColumnMap(trimmedHeaders);
    const effectiveHeaders = trimmedHeaders.map((h) =>
      h ? (autoMap[h] ?? normalizeCatalogImportHeader(h)) : "",
    );
    const hasIdentity = effectiveHeaders.some(
      (h) => h === "product_name" || h === "product_id" || h === "gtin_ean",
    );
    if (!hasIdentity) {
      errors.push(
        "Mapeie ao menos uma coluna de identificação do produto (product_name, product_id ou gtin_ean).",
      );
    }
    return { effectiveHeaders, appliedColumnMap: autoMap, errors };
  }

  const appliedColumnMap: Record<string, string> = {};
  const targetToSource = new Map<string, string>();

  for (const [rawSrc, rawTarget] of explicitEntries) {
    const src = rawSrc.trim();
    const target = rawTarget.trim();
    if (!isValidTargetField(target)) {
      errors.push(
        `Destino de mapeamento desconhecido "${target}" para a coluna "${src}".`,
      );
      continue;
    }
    if (!headerSet.has(src)) {
      errors.push(`Coluna mapeada "${src}" não existe na planilha enviada.`);
      continue;
    }
    const existingSource = targetToSource.get(target);
    if (existingSource && existingSource !== src) {
      errors.push(
        `Campo de destino "${target}" foi mapeado mais de uma vez ("${existingSource}" e "${src}").`,
      );
      continue;
    }
    targetToSource.set(target, src);
    appliedColumnMap[src] = target;
  }

  const effectiveHeaders = trimmedHeaders.map((h) =>
    h ? (appliedColumnMap[h] ?? "") : "",
  );
  const hasIdentity = effectiveHeaders.some(
    (h) => h === "product_name" || h === "product_id" || h === "gtin_ean",
  );
  if (!hasIdentity) {
    errors.push(
      "Mapeie ao menos uma coluna de identificação do produto (product_name, product_id ou gtin_ean).",
    );
  }

  return { effectiveHeaders, appliedColumnMap, errors };
}

export type CatalogImportMappingRecord =
  typeof catalogImportMappings.$inferSelect;

export async function listImportMappings(
  db: Database | Transaction,
  supplierOrganizationId: string,
  sourceType?: "CSV" | "XLSX",
): Promise<CatalogImportMappingRecord[]> {
  const conditions = [
    eq(catalogImportMappings.supplierOrganizationId, supplierOrganizationId),
  ];
  if (sourceType) {
    conditions.push(eq(catalogImportMappings.sourceType, sourceType));
  }
  return db
    .select()
    .from(catalogImportMappings)
    .where(and(...conditions))
    .orderBy(asc(catalogImportMappings.name));
}

export async function getImportMapping(
  db: Database | Transaction,
  supplierOrganizationId: string,
  mappingId: string,
): Promise<CatalogImportMappingRecord | null> {
  const [row] = await db
    .select()
    .from(catalogImportMappings)
    .where(
      and(
        eq(catalogImportMappings.id, mappingId),
        eq(
          catalogImportMappings.supplierOrganizationId,
          supplierOrganizationId,
        ),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function upsertImportMapping(
  db: Database | Transaction,
  params: {
    supplierOrganizationId: string;
    actorUserId: string;
    input: SaveImportMappingInput;
  },
): Promise<CatalogImportMappingRecord> {
  const parsed = saveImportMappingSchema.parse(params.input);

  if (parsed.isDefault) {
    await db
      .update(catalogImportMappings)
      .set({ isDefault: false, updatedByUserId: params.actorUserId })
      .where(
        and(
          eq(
            catalogImportMappings.supplierOrganizationId,
            params.supplierOrganizationId,
          ),
          eq(catalogImportMappings.sourceType, parsed.sourceType),
        ),
      );
  }

  const [saved] = await db
    .insert(catalogImportMappings)
    .values({
      supplierOrganizationId: params.supplierOrganizationId,
      name: parsed.name,
      sourceType: parsed.sourceType,
      sheetName: parsed.sheetName ?? null,
      columnMap: parsed.columnMap,
      isDefault: parsed.isDefault,
      createdByUserId: params.actorUserId,
      updatedByUserId: params.actorUserId,
    })
    .onConflictDoUpdate({
      target: [
        catalogImportMappings.supplierOrganizationId,
        catalogImportMappings.name,
      ],
      set: {
        sourceType: parsed.sourceType,
        sheetName: parsed.sheetName ?? null,
        columnMap: parsed.columnMap,
        isDefault: parsed.isDefault,
        updatedByUserId: params.actorUserId,
        updatedAt: new Date(),
      },
    })
    .returning();

  return saved;
}

export async function deleteImportMapping(
  db: Database | Transaction,
  supplierOrganizationId: string,
  mappingId: string,
): Promise<boolean> {
  const deleted = await db
    .delete(catalogImportMappings)
    .where(
      and(
        eq(catalogImportMappings.id, mappingId),
        eq(
          catalogImportMappings.supplierOrganizationId,
          supplierOrganizationId,
        ),
      ),
    )
    .returning({ id: catalogImportMappings.id });
  return deleted.length > 0;
}
