import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { organizations } from "@/db/schema/auth-orgs";
import {
  canonicalProducts,
  categories,
  segments,
  supplierOfferAvailabilityHistory,
  supplierOfferPriceTiers,
  supplierOffers,
  type AttributeSchema,
} from "@/db/schema/catalog";
import {
  ingestionJobItems,
  ingestionJobs,
  type IngestionStageEntry,
} from "@/db/schema/ingestion";
import { privateStorageObjects } from "@/db/schema/storage";
import {
  getCurrentCorrelationId,
  recordAuditEvent,
  resolveCorrelationId,
} from "@/modules/audit";
import type { Transaction } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  coerceAndValidateCsvAttributes,
  validateProductAttributesDetailed,
  type ProductAttributes,
} from "@/modules/catalog/attribute-validation";
import {
  normalizeAvailabilityQuantity,
  type OfferAvailabilityStatus,
} from "@/modules/catalog/availability";
import {
  parseCsvMatrix,
  validateCatalogMatrix,
  type CsvImportRowReport,
  type CsvParsedOfferRow,
} from "@/modules/catalog/csv-import";
import { neutralizeSpreadsheetFormula } from "@/modules/catalog/spreadsheet-safety";
import type { BaseUnit } from "@/modules/catalog/units";
import { createDrizzleOutboxStore } from "@/modules/notifications/outbox";
import { recordPublicOfferPriceSnapshots } from "@/modules/price-history/recording";
import {
  createStructuredLogger,
  sanitizeOperationalError,
  type StructuredLogger,
} from "@/modules/observability";
import {
  createScopedPrivateStorage,
  readStoredObjectKey,
  StorageError,
} from "@/modules/storage";
import {
  getImportMapping,
  resolveAndValidateColumnMap,
  suggestColumnMap,
} from "./mapping";
import {
  CSV_MAX_BYTES,
  CSV_MIME,
  hasSuspiciousSpreadsheetFormula,
  parseXlsxWorkbook,
  XLSX_MAX_BYTES,
  XLSX_MAX_ROWS,
  XLSX_MIME,
  XlsxError,
} from "./xlsx";

export const CATALOG_INGESTION_JOB_TYPE = "CATALOG_INGESTION_JOB" as const;
const INGESTION_RETENTION_DAYS = 30;

export class IngestionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: 400 | 403 | 404 | 409 | 413 | 415 | 422 = 400,
  ) {
    super(message);
    this.name = "IngestionError";
  }
}

export type IngestionSourceType = "CSV" | "XLSX";
export type IngestionJobRecord = typeof ingestionJobs.$inferSelect;
export type IngestionJobItemRecord = typeof ingestionJobItems.$inferSelect;

type IndexedProduct = {
  id: string;
  categoryId: string;
  brand: string | null;
  gtinEan: string | null;
  baseUnit: BaseUnit;
  attributes: ProductAttributes;
};

type ExtractedMatrix = {
  sheetNames: string[];
  selectedSheet: string | null;
  headers: string[];
  rows: Array<{
    rowNumber: number;
    cells: string[];
    extraErrors: string[];
  }>;
};

function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

function stableJson(value: Record<string, string>): string {
  const entries = Object.entries(value)
    .filter(([, v]) => v.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

export function computeSourceSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function computeIngestionIdempotencyKey(params: {
  sourceType: IngestionSourceType;
  sourceSha256: string;
  sheetName?: string | null;
  columnMap?: Record<string, string> | null;
}): string {
  const payload = JSON.stringify([
    params.sourceType,
    params.sourceSha256,
    params.sheetName ?? "",
    stableJson(params.columnMap ?? {}),
  ]);
  return `ingestion:${createHash("sha256").update(payload).digest("hex")}`;
}

export function extractMatrixFromFile(params: {
  sourceType: IngestionSourceType;
  bytes: Uint8Array;
  sheetName?: string | null;
  maxRows?: number;
}): ExtractedMatrix {
  const maxRows = params.maxRows ?? XLSX_MAX_ROWS;
  if (params.sourceType === "XLSX") {
    const parsed = parseXlsxWorkbook(params.bytes, {
      sheetName: params.sheetName,
      maxRows,
    });
    return {
      sheetNames: parsed.sheetNames,
      selectedSheet: parsed.selectedSheet,
      headers: parsed.headers,
      rows: parsed.rows.map((r) => ({
        rowNumber: r.rowNumber,
        cells: r.cells,
        extraErrors: r.cellErrors,
      })),
    };
  }

  if (params.bytes.byteLength === 0) {
    throw new IngestionError("EMPTY_CSV", "Arquivo CSV está vazio.", 422);
  }
  if (params.bytes.byteLength > CSV_MAX_BYTES) {
    throw new IngestionError(
      "CSV_TOO_LARGE",
      `Arquivo CSV excede o limite máximo de ${Math.round(CSV_MAX_BYTES / (1024 * 1024))} MB.`,
      413,
    );
  }
  if (params.bytes.includes(0)) {
    throw new IngestionError(
      "INVALID_CSV_BINARY",
      "Arquivo CSV inválido (conteúdo binário detectado).",
      415,
    );
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(params.bytes);
  } catch {
    throw new IngestionError(
      "INVALID_CSV_ENCODING",
      "Arquivo CSV deve estar codificado em UTF-8.",
      415,
    );
  }

  const { rows } = parseCsvMatrix(text);
  if (rows.length < 2) {
    throw new IngestionError(
      "EMPTY_CSV",
      "O CSV precisa conter um cabeçalho e ao menos uma linha de dados.",
      422,
    );
  }
  if (rows.length - 1 > maxRows) {
    throw new IngestionError(
      "CSV_ROW_LIMIT",
      `O CSV excede o limite máximo de ${maxRows} linhas de dados.`,
      422,
    );
  }

  const headers = rows[0].cells.map((c) => c.replace(/^\uFEFF/, "").trim());
  return {
    sheetNames: [],
    selectedSheet: null,
    headers,
    rows: rows.slice(1).map((r) => {
      const extraErrors: string[] = [];
      r.cells.forEach((cell, idx) => {
        if (cell.length > 0 && hasSuspiciousSpreadsheetFormula(cell)) {
          extraErrors.push(`Coluna ${idx + 1} contém fórmula não permitida.`);
        }
      });
      return {
        rowNumber: r.rowNumber,
        cells: r.cells,
        extraErrors,
      };
    }),
  };
}

type EvaluatedRow = {
  rowNumber: number;
  status: "VALID" | "DUPLICATE" | "ERROR";
  action: "create_product_and_offer" | "upsert_offer" | "none";
  dedupeKey: string | null;
  sku: string | null;
  productName: string;
  categorySlug: string | null;
  categoryId: string | null;
  matchedProduct: IndexedProduct | null;
  resolvedNewProductAttributes: ProductAttributes;
  parsed: CsvParsedOfferRow | null;
  rawData: Record<string, string>;
  report: CsvImportRowReport;
  errors: string[];
};

async function evaluateCatalogMatrix(
  db: Database | Transaction,
  params: {
    headers: string[];
    effectiveHeaders: string[];
    rows: ExtractedMatrix["rows"];
    mappingErrors: string[];
  },
): Promise<{
  evaluatedRows: EvaluatedRow[];
  indexProduct: (
    categoryId: string,
    name: string,
    product: IndexedProduct,
  ) => void;
}> {
  const allCategories = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      segmentSlug: segments.slug,
      attributeSchema: categories.attributeSchema,
    })
    .from(categories)
    .innerJoin(segments, eq(categories.segmentId, segments.id));

  const categoriesBySlug = new Map<
    string,
    Array<{ id: string; segmentSlug: string }>
  >();
  const categorySchemaById = new Map<string, AttributeSchema>();
  for (const cat of allCategories) {
    const key = cat.slug.toLowerCase();
    const list = categoriesBySlug.get(key) ?? [];
    list.push({ id: cat.id, segmentSlug: cat.segmentSlug.toLowerCase() });
    categoriesBySlug.set(key, list);
    categorySchemaById.set(cat.id, cat.attributeSchema);
  }

  const existingProducts = await db
    .select({
      id: canonicalProducts.id,
      name: canonicalProducts.name,
      brand: canonicalProducts.brand,
      categoryId: canonicalProducts.categoryId,
      gtinEan: canonicalProducts.gtinEan,
      baseUnit: canonicalProducts.baseUnit,
      attributes: canonicalProducts.attributes,
    })
    .from(canonicalProducts);

  const productById = new Map<string, IndexedProduct>();
  const productByEan = new Map<string, IndexedProduct>();
  const productByCategoryAndName = new Map<string, IndexedProduct[]>();

  const indexProduct = (
    categoryId: string,
    name: string,
    product: IndexedProduct,
  ) => {
    productById.set(product.id, product);
    if (product.gtinEan) productByEan.set(product.gtinEan, product);
    const key = `${categoryId}::${normalizeName(name)}`;
    const list = productByCategoryAndName.get(key) ?? [];
    list.push(product);
    productByCategoryAndName.set(key, list);
  };

  for (const prod of existingProducts) {
    indexProduct(prod.categoryId, prod.name, {
      id: prod.id,
      categoryId: prod.categoryId,
      brand: prod.brand,
      gtinEan: prod.gtinEan,
      baseUnit: prod.baseUnit,
      attributes: prod.attributes,
    });
  }

  const validated = validateCatalogMatrix(params.effectiveHeaders, params.rows);
  const seenDedupeKeys = new Set<string>();
  const evaluatedRows: EvaluatedRow[] = [];

  for (let i = 0; i < validated.length; i++) {
    const item = validated[i];
    const sourceRow = params.rows[i];

    const rawData: Record<string, string> = {};
    params.effectiveHeaders.forEach((targetHeader, idx) => {
      const key = targetHeader || params.headers[idx] || `col_${idx + 1}`;
      const val = sourceRow.cells[idx] ?? "";
      if (val !== "") {
        rawData[key] = val;
      }
    });

    if (params.mappingErrors.length > 0) {
      const errors = [...params.mappingErrors, ...item.report.errors];
      evaluatedRows.push({
        rowNumber: item.rowNumber,
        status: "ERROR",
        action: "none",
        dedupeKey: null,
        sku: item.report.sku,
        productName: item.report.productName,
        categorySlug: item.report.categorySlug,
        categoryId: null,
        matchedProduct: null,
        resolvedNewProductAttributes: {},
        parsed: null,
        rawData,
        report: {
          ...item.report,
          status: "error",
          action: "none",
          errors,
        },
        errors,
      });
      continue;
    }

    if (!item.data) {
      const errors = [...item.report.errors];
      evaluatedRows.push({
        rowNumber: item.rowNumber,
        status: "ERROR",
        action: "none",
        dedupeKey: null,
        sku: item.report.sku,
        productName: item.report.productName,
        categorySlug: item.report.categorySlug,
        categoryId: null,
        matchedProduct: null,
        resolvedNewProductAttributes: {},
        parsed: null,
        rawData,
        report: { ...item.report, status: "error", action: "none", errors },
        errors,
      });
      continue;
    }

    const row = item.data;
    const rowErrors: string[] = [];

    let categoryId: string | null = null;
    if (row.categorySlug) {
      const matches = categoriesBySlug.get(row.categorySlug) ?? [];
      if (matches.length === 0) {
        rowErrors.push(`Categoria "${row.categorySlug}" não encontrada.`);
      } else if (matches.length === 1) {
        if (row.segmentSlug && matches[0].segmentSlug !== row.segmentSlug) {
          rowErrors.push(
            `Categoria "${row.categorySlug}" não pertence ao segmento "${row.segmentSlug}".`,
          );
        } else {
          categoryId = matches[0].id;
        }
      } else if (row.segmentSlug) {
        const bySeg = matches.find((m) => m.segmentSlug === row.segmentSlug);
        if (!bySeg) {
          rowErrors.push(
            `Categoria "${row.categorySlug}" não encontrada no segmento "${row.segmentSlug}".`,
          );
        } else {
          categoryId = bySeg.id;
        }
      } else {
        rowErrors.push(
          `Categoria "${row.categorySlug}" é ambígua entre segmentos; informe segment_slug.`,
        );
      }
    }

    let matchedProduct: IndexedProduct | null = null;
    if (row.productId) {
      matchedProduct = productById.get(row.productId) ?? null;
      if (!matchedProduct) {
        rowErrors.push(`Produto canônico "${row.productId}" não encontrado.`);
      }
    }
    if (!matchedProduct && !row.productId && row.gtinEan) {
      matchedProduct = productByEan.get(row.gtinEan) ?? null;
    }
    if (!matchedProduct && !row.productId && categoryId && row.productName) {
      const rawCandidates =
        productByCategoryAndName.get(
          `${categoryId}::${normalizeName(row.productName)}`,
        ) ?? [];
      const rowBrandKey = row.brand?.trim().toLowerCase() ?? "";
      const candidates = rawCandidates.filter((c) => {
        if (row.gtinEan && c.gtinEan && c.gtinEan !== row.gtinEan) {
          return false;
        }
        const candBrandKey = c.brand?.trim().toLowerCase() ?? "";
        if (rowBrandKey && candBrandKey && candBrandKey !== rowBrandKey) {
          return false;
        }
        return true;
      });
      if (candidates.length === 1) {
        matchedProduct = candidates[0];
      } else if (candidates.length > 1) {
        const byBrand = candidates.filter(
          (c) => (c.brand?.trim().toLowerCase() ?? "") === rowBrandKey,
        );
        if (byBrand.length === 1) {
          matchedProduct = byBrand[0];
        } else {
          rowErrors.push(
            "Múltiplos produtos canônicos com o mesmo nome na categoria; informe product_id ou gtin_ean.",
          );
        }
      }
    }

    if (matchedProduct && row.baseUnitProvided) {
      if (matchedProduct.baseUnit !== row.baseUnit) {
        rowErrors.push(
          `Unidade base "${row.baseUnit}" diverge do produto canônico (${matchedProduct.baseUnit}).`,
        );
      }
    }
    if (!matchedProduct && !row.productId) {
      if (!row.productName) {
        rowErrors.push("product_name é obrigatório para criar um produto.");
      }
      if (!categoryId && !row.categorySlug) {
        rowErrors.push("category_slug é obrigatório para criar um produto.");
      }
    }

    let resolvedNewProductAttributes: ProductAttributes = {};
    if (matchedProduct) {
      const schema = categorySchemaById.get(matchedProduct.categoryId) ?? {};
      const existingIssues = validateProductAttributesDetailed(
        matchedProduct.attributes,
        schema,
      );
      if (existingIssues.length > 0) {
        rowErrors.push(
          `Produto canônico com atributos técnicos incompletos/inválidos: ${existingIssues.map((iss) => iss.message).join(" ")}`,
        );
      }
    } else if (categoryId) {
      const schema = categorySchemaById.get(categoryId) ?? {};
      const attrResult = coerceAndValidateCsvAttributes(
        row.rawAttributes,
        schema,
      );
      resolvedNewProductAttributes = attrResult.attributes;
      if (attrResult.issues.length > 0) {
        rowErrors.push(...attrResult.issues.map((iss) => iss.message));
      }
    }

    if (rowErrors.length > 0) {
      evaluatedRows.push({
        rowNumber: item.rowNumber,
        status: "ERROR",
        action: "none",
        dedupeKey: null,
        sku: row.sku,
        productName: item.report.productName,
        categorySlug: row.categorySlug,
        categoryId,
        matchedProduct,
        resolvedNewProductAttributes,
        parsed: row,
        rawData,
        report: {
          ...item.report,
          status: "error",
          action: "none",
          errors: rowErrors,
        },
        errors: rowErrors,
      });
      continue;
    }

    const dedupeKey = row.sku
      ? `sku:${row.sku.toLowerCase()}`
      : `offer:${matchedProduct?.id ?? `${categoryId}::${normalizeName(row.productName)}`}|${row.packUnit.toLowerCase()}|${row.packQuantity}`;

    if (seenDedupeKeys.has(dedupeKey)) {
      const dupError = `Linha duplicada no mesmo lote (${row.sku ? `SKU ${row.sku}` : row.productName}).`;
      evaluatedRows.push({
        rowNumber: item.rowNumber,
        status: "DUPLICATE",
        action: "none",
        dedupeKey,
        sku: row.sku,
        productName: item.report.productName,
        categorySlug: row.categorySlug,
        categoryId,
        matchedProduct,
        resolvedNewProductAttributes,
        parsed: row,
        rawData,
        report: {
          ...item.report,
          status: "error",
          action: "none",
          errors: [dupError],
        },
        errors: [dupError],
      });
      continue;
    }
    seenDedupeKeys.add(dedupeKey);

    const action = matchedProduct ? "upsert_offer" : "create_product_and_offer";
    evaluatedRows.push({
      rowNumber: item.rowNumber,
      status: "VALID",
      action,
      dedupeKey,
      sku: row.sku,
      productName: item.report.productName,
      categorySlug: row.categorySlug,
      categoryId,
      matchedProduct,
      resolvedNewProductAttributes,
      parsed: row,
      rawData,
      report: {
        ...item.report,
        status: "valid",
        action,
        errors: [],
      },
      errors: [],
    });
  }

  return { evaluatedRows, indexProduct };
}

export type CatalogImportPreviewResult = {
  sourceType: IngestionSourceType;
  sheetNames: string[];
  selectedSheet: string | null;
  headers: string[];
  suggestedColumnMap: Record<string, string>;
  appliedColumnMap: Record<string, string>;
  mappingErrors: string[];
  summary: {
    totalRows: number;
    validRows: number;
    duplicateRows: number;
    errorRows: number;
    wouldCreateProducts: number;
    wouldUpsertOffers: number;
  };
  rows: Array<
    CsvImportRowReport & {
      dedupeStatus: "VALID" | "DUPLICATE" | "ERROR";
    }
  >;
};

export async function previewCatalogImport(
  db: Database | Transaction,
  params: {
    supplierOrganizationId: string;
    sourceType: IngestionSourceType;
    bytes: Uint8Array;
    sheetName?: string | null;
    mappingId?: string | null;
    columnMap?: Record<string, string> | null;
  },
): Promise<CatalogImportPreviewResult> {
  const [supplier] = await db
    .select({ id: organizations.id, isSupplier: organizations.isSupplier })
    .from(organizations)
    .where(eq(organizations.id, params.supplierOrganizationId))
    .limit(1);

  if (!supplier || !supplier.isSupplier) {
    throw new IngestionError(
      "SUPPLIER_NOT_FOUND",
      "Organização fornecedora não encontrada.",
      404,
    );
  }

  let effectiveColumnMap = params.columnMap ?? null;
  let effectiveSheetName = params.sheetName ?? null;
  if (params.mappingId) {
    const saved = await getImportMapping(
      db,
      params.supplierOrganizationId,
      params.mappingId,
    );
    if (!saved) {
      throw new IngestionError(
        "MAPPING_NOT_FOUND",
        "Mapeamento de colunas não encontrado.",
        404,
      );
    }
    if (!effectiveColumnMap || Object.keys(effectiveColumnMap).length === 0) {
      effectiveColumnMap = saved.columnMap;
    }
    if (!effectiveSheetName && saved.sheetName) {
      effectiveSheetName = saved.sheetName;
    }
  }

  const extracted = extractMatrixFromFile({
    sourceType: params.sourceType,
    bytes: params.bytes,
    sheetName: effectiveSheetName,
  });

  const suggestedColumnMap = suggestColumnMap(extracted.headers);
  const {
    effectiveHeaders,
    appliedColumnMap,
    errors: mappingErrors,
  } = resolveAndValidateColumnMap(extracted.headers, effectiveColumnMap);

  const { evaluatedRows } = await evaluateCatalogMatrix(db, {
    headers: extracted.headers,
    effectiveHeaders,
    rows: extracted.rows,
    mappingErrors,
  });

  let validRows = 0;
  let duplicateRows = 0;
  let errorRows = 0;
  let wouldCreateProducts = 0;
  let wouldUpsertOffers = 0;

  for (const r of evaluatedRows) {
    if (r.status === "VALID") {
      validRows++;
      wouldUpsertOffers++;
      if (r.action === "create_product_and_offer") {
        wouldCreateProducts++;
      }
    } else if (r.status === "DUPLICATE") {
      duplicateRows++;
    } else {
      errorRows++;
    }
  }

  return {
    sourceType: params.sourceType,
    sheetNames: extracted.sheetNames,
    selectedSheet: extracted.selectedSheet,
    headers: extracted.headers,
    suggestedColumnMap,
    appliedColumnMap,
    mappingErrors,
    summary: {
      totalRows: evaluatedRows.length,
      validRows,
      duplicateRows,
      errorRows,
      wouldCreateProducts,
      wouldUpsertOffers,
    },
    rows: evaluatedRows.map((r) => ({
      ...r.report,
      dedupeStatus: r.status,
    })),
  };
}

function createIngestionPrivateStorage(organizationId: string) {
  return createScopedPrivateStorage(
    async (entity) =>
      entity.type === "catalog_ingestion" ? organizationId : null,
    async () => "CLEAN",
    {
      allowedMimes: [XLSX_MIME, CSV_MIME],
      maxBytes: XLSX_MAX_BYTES,
    },
  );
}

export async function enqueueCatalogIngestionJob(
  db: Database,
  params: {
    supplierOrganizationId: string;
    actorUserId: string;
    sourceType: IngestionSourceType;
    filename: string;
    bytes: Uint8Array;
    sheetName?: string | null;
    mappingId?: string | null;
    columnMap?: Record<string, string> | null;
    idempotencyKey?: string | null;
    allowDuplicate?: boolean;
    parentJobId?: string | null;
    correlationId?: string;
  },
): Promise<{ job: IngestionJobRecord; deduplicated: boolean }> {
  const correlationId =
    params.correlationId ?? getCurrentCorrelationId() ?? resolveCorrelationId();

  const sourceSha256 = computeSourceSha256(params.bytes);

  // Resolve supplier ownership and optional saved mapping BEFORE extracting
  // the workbook so a mappingId without an explicit sheetName selects the
  // saved sheet rather than defaulting to the first sheet.
  const mappingResolution = await withTenant(
    {
      organizationId: params.supplierOrganizationId,
      userId: params.actorUserId,
    },
    "company:read",
    async (tx) => {
      const [supplier] = await tx
        .select({ id: organizations.id, isSupplier: organizations.isSupplier })
        .from(organizations)
        .where(eq(organizations.id, params.supplierOrganizationId))
        .limit(1);
      if (!supplier || !supplier.isSupplier) {
        throw new IngestionError(
          "SUPPLIER_NOT_FOUND",
          "Organização fornecedora não encontrada.",
          404,
        );
      }

      let resolvedColumnMap = params.columnMap ?? {};
      let effectiveSheetName = params.sheetName?.trim() || null;
      if (params.mappingId) {
        const saved = await getImportMapping(
          tx,
          params.supplierOrganizationId,
          params.mappingId,
        );
        if (!saved) {
          throw new IngestionError(
            "MAPPING_NOT_FOUND",
            "Mapeamento de colunas não encontrado.",
            404,
          );
        }
        if (Object.keys(resolvedColumnMap).length === 0) {
          resolvedColumnMap = saved.columnMap;
        }
        if (!effectiveSheetName && saved.sheetName) {
          effectiveSheetName = saved.sheetName;
        }
      }

      return { resolvedColumnMap, effectiveSheetName };
    },
  );

  // Validate file integrity and limits before persisting or queuing.
  const extracted = extractMatrixFromFile({
    sourceType: params.sourceType,
    bytes: params.bytes,
    sheetName: mappingResolution.effectiveSheetName,
  });

  const resolvedColumnMap = mappingResolution.resolvedColumnMap;
  const resolvedSheetName =
    mappingResolution.effectiveSheetName || extracted.selectedSheet || null;

  const baseKey =
    params.idempotencyKey?.trim() ||
    computeIngestionIdempotencyKey({
      sourceType: params.sourceType,
      sourceSha256,
      sheetName: resolvedSheetName,
      columnMap: resolvedColumnMap,
    });

  const finalKey = params.allowDuplicate
    ? `${baseKey}:dup:${randomUUID().slice(0, 8)}`.slice(0, 256)
    : baseKey.slice(0, 256);

  // Check idempotency inside tenant transaction.
  const existing = params.allowDuplicate
    ? null
    : await withTenant(
        {
          organizationId: params.supplierOrganizationId,
          userId: params.actorUserId,
        },
        "company:read",
        async (tx) => {
          const [row] = await tx
            .select()
            .from(ingestionJobs)
            .where(
              and(
                eq(
                  ingestionJobs.supplierOrganizationId,
                  params.supplierOrganizationId,
                ),
                eq(ingestionJobs.idempotencyKey, finalKey),
              ),
            )
            .limit(1);
          return row ?? null;
        },
      );

  const precheck = {
    existing,
    resolvedColumnMap,
    resolvedSheetName,
    finalKey,
  };

  const outbox = createDrizzleOutboxStore(db);
  const ensureOutboxEvent = async (jobRecord: IngestionJobRecord) => {
    await outbox.enqueue(
      {
        type: CATALOG_INGESTION_JOB_TYPE,
        aggregateType: "ingestion_job",
        aggregateId: jobRecord.id,
        channel: "IN_APP",
        idempotencyKey: jobRecord.idempotencyKey,
        correlationId: jobRecord.correlationId || correlationId,
        payload: {
          jobId: jobRecord.id,
          supplierOrganizationId: jobRecord.supplierOrganizationId,
          sourceType: jobRecord.sourceType,
        },
      },
      jobRecord.idempotencyKey,
    );
  };

  if (precheck.existing) {
    if (precheck.existing.status === "QUEUED") {
      await ensureOutboxEvent(precheck.existing);
    }
    return { job: precheck.existing, deduplicated: true };
  }

  const jobId = randomUUID();
  const safeFilename =
    params.filename.replace(/[^\w.\-() ]+/g, "_").slice(0, 200) ||
    `catalogo.${params.sourceType.toLowerCase()}`;
  const expectedExt = params.sourceType === "XLSX" ? ".xlsx" : ".csv";
  const uploadFilename = safeFilename.toLowerCase().endsWith(expectedExt)
    ? safeFilename
    : `${safeFilename}${expectedExt}`;

  const storage = createIngestionPrivateStorage(params.supplierOrganizationId);
  const retainUntil = new Date(
    Date.now() + INGESTION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const uploadBytes = new Uint8Array(params.bytes.byteLength);
  uploadBytes.set(params.bytes);
  const uploadFile = new File([uploadBytes], uploadFilename, {
    type: params.sourceType === "XLSX" ? XLSX_MIME : CSV_MIME,
  });

  const stored = await storage.upload(
    { type: "catalog_ingestion", id: jobId },
    uploadFile,
    retainUntil,
  );

  const enteredAt = new Date().toISOString();
  const createdJob = await withTenant(
    {
      organizationId: params.supplierOrganizationId,
      userId: params.actorUserId,
    },
    "company:read",
    async (tx) => {
      const [inserted] = await tx
        .insert(ingestionJobs)
        .values({
          id: jobId,
          supplierOrganizationId: params.supplierOrganizationId,
          actorUserId: params.actorUserId,
          sourceType: params.sourceType,
          sourceFilename: safeFilename,
          sourceSha256,
          storageObjectId: stored.id,
          sheetName: precheck.resolvedSheetName,
          mappingId: params.mappingId ?? null,
          columnMap: precheck.resolvedColumnMap,
          idempotencyKey: precheck.finalKey,
          correlationId,
          parentJobId: params.parentJobId ?? null,
          status: "QUEUED",
          stage: "COLLECTING",
          stageHistory: [{ stage: "COLLECTING", enteredAt }],
          totalRows: extracted.rows.length,
        })
        .onConflictDoNothing({
          target: [
            ingestionJobs.supplierOrganizationId,
            ingestionJobs.idempotencyKey,
          ],
        })
        .returning();

      if (!inserted) {
        const [raceExisting] = await tx
          .select()
          .from(ingestionJobs)
          .where(
            and(
              eq(
                ingestionJobs.supplierOrganizationId,
                params.supplierOrganizationId,
              ),
              eq(ingestionJobs.idempotencyKey, precheck.finalKey),
            ),
          )
          .limit(1);
        return { job: raceExisting, deduplicated: true };
      }

      return { job: inserted, deduplicated: false };
    },
  );

  if (createdJob.deduplicated) {
    await storage
      .delete({ type: "catalog_ingestion", id: jobId }, stored.id)
      .catch(() => {});
    if (createdJob.job.status === "QUEUED") {
      await ensureOutboxEvent(createdJob.job);
    }
    return createdJob;
  }

  await ensureOutboxEvent(createdJob.job);

  await recordAuditEvent(db, {
    organizationId: params.supplierOrganizationId,
    actorUserId: params.actorUserId,
    action: "ingestion.job_enqueued",
    entityType: "ingestion_job",
    entityId: createdJob.job.id,
    correlationId,
    outcome: "SUCCESS",
    source: "API",
    metadata: {
      sourceType: params.sourceType,
      totalRows: extracted.rows.length,
      parentJobId: params.parentJobId ?? null,
    },
  });

  return createdJob;
}

function appendStage(
  history: IngestionStageEntry[],
  stage: string,
): IngestionStageEntry[] {
  return [...history, { stage, enteredAt: new Date().toISOString() }];
}

export async function executeCatalogIngestionJob(
  db: Database,
  jobId: string,
  options: {
    correlationId?: string;
    logger?: StructuredLogger;
    signal?: AbortSignal;
  } = {},
): Promise<IngestionJobRecord> {
  const checkAborted = () => {
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error("Execução do job interrompida por tempo limite.");
    }
  };
  checkAborted();
  const logger =
    options.logger ??
    createStructuredLogger({ component: "catalog-ingestion-worker" });

  const [job] = await db
    .select()
    .from(ingestionJobs)
    .where(eq(ingestionJobs.id, jobId))
    .limit(1);

  if (!job) {
    throw new IngestionError(
      "JOB_NOT_FOUND",
      "Job de ingestão não encontrado.",
      404,
    );
  }

  if (job.status === "COMPLETED" || job.status === "CANCELLED") {
    return job;
  }

  const correlationId =
    options.correlationId ?? job.correlationId ?? resolveCorrelationId();

  if (!job.actorUserId) {
    throw new IngestionError(
      "MISSING_ACTOR",
      "Job de ingestão sem usuário autorizado associado.",
      403,
    );
  }
  const actorUserId = job.actorUserId;
  const tenant = {
    organizationId: job.supplierOrganizationId,
    userId: actorUserId,
  };

  let stageHistory: IngestionStageEntry[] = Array.isArray(job.stageHistory)
    ? [...job.stageHistory]
    : [];

  const transitionStage = async (
    stage: IngestionJobRecord["stage"],
    extra: Partial<typeof ingestionJobs.$inferInsert> = {},
  ) => {
    checkAborted();
    stageHistory = appendStage(stageHistory, stage);
    await withTenant(tenant, "company:read", async (tx) => {
      await tx
        .update(ingestionJobs)
        .set({
          stage,
          stageHistory,
          ...extra,
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, job.id));
    });
  };

  const startedAt = new Date();
  logger.info(
    "ingestion.job.started",
    {
      jobId: job.id,
      supplierOrganizationId: job.supplierOrganizationId,
      sourceType: job.sourceType,
    },
    correlationId,
  );

  try {
    // Stage 1: COLLECTING
    await transitionStage("COLLECTING", {
      status: "RUNNING",
      startedAt,
      errorSummary: null,
    });

    if (!job.storageObjectId) {
      throw new IngestionError(
        "MISSING_STORAGE_OBJECT",
        "Arquivo de origem do job não está disponível no armazenamento.",
        422,
      );
    }

    const [storageObj] = await db
      .select()
      .from(privateStorageObjects)
      .where(
        and(
          eq(privateStorageObjects.id, job.storageObjectId),
          eq(privateStorageObjects.organizationId, job.supplierOrganizationId),
          eq(privateStorageObjects.entityType, "catalog_ingestion"),
          eq(privateStorageObjects.entityId, job.id),
        ),
      )
      .limit(1);

    if (!storageObj || storageObj.scanStatus !== "CLEAN") {
      throw new IngestionError(
        "STORAGE_OBJECT_UNAVAILABLE",
        "Arquivo de origem indisponível ou não aprovado na inspeção.",
        422,
      );
    }

    const fileBytes = await readStoredObjectKey(storageObj.key);
    const actualSha = computeSourceSha256(fileBytes);
    if (actualSha !== job.sourceSha256) {
      throw new IngestionError(
        "CHECKSUM_MISMATCH",
        "Integridade do arquivo de importação falhou (SHA-256 divergente).",
        422,
      );
    }

    // Stage 2: EXTRACTING
    await transitionStage("EXTRACTING");
    const extracted = extractMatrixFromFile({
      sourceType: job.sourceType,
      bytes: fileBytes,
      sheetName: job.sheetName,
    });

    // Stage 3: NORMALIZING
    await transitionStage("NORMALIZING", { totalRows: extracted.rows.length });
    const { effectiveHeaders, errors: mappingErrors } =
      resolveAndValidateColumnMap(extracted.headers, job.columnMap);

    // Stage 4: VALIDATING & Stage 5: DEDUPLICATING & Stage 6: ENRICHING
    await transitionStage("VALIDATING");
    const { evaluatedRows, indexProduct } = await withTenant(
      tenant,
      "company:read",
      async (tx) =>
        evaluateCatalogMatrix(tx, {
          headers: extracted.headers,
          effectiveHeaders,
          rows: extracted.rows,
          mappingErrors,
        }),
    );

    await transitionStage("DEDUPLICATING");
    await transitionStage("ENRICHING");

    // Stage 7: PUBLISHING (row-by-row isolation inside tenant transactions so partial failures never publish invalid rows)
    await transitionStage("PUBLISHING");

    let processedRows = 0;
    let validRows = 0;
    let publishedRows = 0;
    let createdProducts = 0;
    let upsertedOffers = 0;
    let duplicateRows = 0;
    let errorRows = 0;

    const availabilitySource =
      job.sourceType === "XLSX" ? "XLSX_IMPORT" : "CSV_IMPORT";
    const batchCreatedByEan = new Map<string, IndexedProduct>();
    const batchCreatedByCatNameBrand = new Map<string, IndexedProduct>();
    const batchPublishedOfferKeys = new Set<string>();

    for (const row of evaluatedRows) {
      checkAborted();
      processedRows++;

      if (row.status === "DUPLICATE") {
        duplicateRows++;
        await withTenant(tenant, "company:read", async (tx) => {
          await tx
            .insert(ingestionJobItems)
            .values({
              jobId: job.id,
              supplierOrganizationId: job.supplierOrganizationId,
              rowNumber: row.rowNumber,
              dedupeKey: row.dedupeKey,
              status: "DUPLICATE",
              action: "none",
              sku: row.sku,
              productName: row.productName,
              categorySlug: row.categorySlug,
              rawData: row.rawData,
              errors: row.errors,
            })
            .onConflictDoUpdate({
              target: [ingestionJobItems.jobId, ingestionJobItems.rowNumber],
              set: {
                dedupeKey: row.dedupeKey,
                status: "DUPLICATE",
                action: "none",
                sku: row.sku,
                productName: row.productName,
                categorySlug: row.categorySlug,
                rawData: row.rawData,
                errors: row.errors,
                updatedAt: new Date(),
              },
            });
        });
        continue;
      }

      if (row.status !== "VALID" || !row.parsed) {
        errorRows++;
        await withTenant(tenant, "company:read", async (tx) => {
          await tx
            .insert(ingestionJobItems)
            .values({
              jobId: job.id,
              supplierOrganizationId: job.supplierOrganizationId,
              rowNumber: row.rowNumber,
              dedupeKey: row.dedupeKey,
              status: "ERROR",
              action: "none",
              sku: row.sku,
              productName: row.productName,
              categorySlug: row.categorySlug,
              rawData: row.rawData,
              errors: row.errors,
            })
            .onConflictDoUpdate({
              target: [ingestionJobItems.jobId, ingestionJobItems.rowNumber],
              set: {
                status: "ERROR",
                action: "none",
                sku: row.sku,
                productName: row.productName,
                categorySlug: row.categorySlug,
                rawData: row.rawData,
                errors: row.errors,
                updatedAt: new Date(),
              },
            });
        });
        continue;
      }

      validRows++;
      const parsed = row.parsed;

      try {
        const publishResult = await withTenant(
          tenant,
          "company:read",
          async (tx) => {
            let productId = row.matchedProduct?.id;
            let productBaseUnit =
              row.matchedProduct?.baseUnit ?? parsed.baseUnit;
            let createdProduct: IndexedProduct | null = null;

            if (!productId) {
              const catNameBrandKey = `${row.categoryId}::${normalizeName(parsed.productName)}::${parsed.brand?.toLowerCase() ?? ""}`;
              const batchMatch =
                (parsed.gtinEan
                  ? batchCreatedByEan.get(parsed.gtinEan)
                  : undefined) ??
                (() => {
                  const candidate =
                    batchCreatedByCatNameBrand.get(catNameBrandKey);
                  if (!candidate) return undefined;
                  if (
                    parsed.gtinEan &&
                    candidate.gtinEan &&
                    candidate.gtinEan !== parsed.gtinEan
                  ) {
                    return undefined;
                  }
                  return candidate;
                })();
              if (batchMatch) {
                if (
                  parsed.baseUnitProvided &&
                  batchMatch.baseUnit !== parsed.baseUnit
                ) {
                  throw new IngestionError(
                    "BASE_UNIT_MISMATCH",
                    `Unidade base "${parsed.baseUnit}" diverge do produto canônico (${batchMatch.baseUnit}).`,
                    422,
                  );
                }
                productId = batchMatch.id;
                productBaseUnit = batchMatch.baseUnit;
              }
            }

            if (productId) {
              const offerKey = `${productId}::${parsed.packUnit}::${parsed.packQuantity}`;
              if (batchPublishedOfferKeys.has(offerKey)) {
                const dupErrors = [
                  "Oferta duplicada no mesmo lote para o mesmo produto e embalagem.",
                ];
                await tx
                  .insert(ingestionJobItems)
                  .values({
                    jobId: job.id,
                    supplierOrganizationId: job.supplierOrganizationId,
                    rowNumber: row.rowNumber,
                    dedupeKey: row.dedupeKey,
                    status: "DUPLICATE",
                    action: "none",
                    sku: row.sku,
                    productName: row.productName,
                    categorySlug: row.categorySlug,
                    canonicalProductId: productId,
                    rawData: row.rawData,
                    errors: dupErrors,
                  })
                  .onConflictDoUpdate({
                    target: [
                      ingestionJobItems.jobId,
                      ingestionJobItems.rowNumber,
                    ],
                    set: {
                      status: "DUPLICATE",
                      action: "none",
                      canonicalProductId: productId,
                      errors: dupErrors,
                      updatedAt: new Date(),
                    },
                  });
                return {
                  createdProduct: null,
                  duplicate: true,
                  offerKey: null as string | null,
                };
              }
            }

            if (!productId) {
              const [inserted] = await tx
                .insert(canonicalProducts)
                .values({
                  categoryId: row.categoryId!,
                  name: parsed.productName,
                  brand: parsed.brand,
                  gtinEan: parsed.gtinEan,
                  ncm: parsed.ncm,
                  baseUnit: parsed.baseUnit,
                  restricted: parsed.restricted,
                  requiredBuyerDocTypes: [],
                  attributes: row.resolvedNewProductAttributes,
                  attributeSchemaIssues: [],
                  attributeSchemaCheckedAt: new Date(),
                })
                .returning({ id: canonicalProducts.id });
              productId = inserted.id;
              createdProduct = {
                id: inserted.id,
                categoryId: row.categoryId!,
                brand: parsed.brand,
                gtinEan: parsed.gtinEan,
                baseUnit: parsed.baseUnit,
                attributes: row.resolvedNewProductAttributes,
              };
              if (parsed.gtinEan) {
                batchCreatedByEan.set(parsed.gtinEan, createdProduct);
              }
              batchCreatedByCatNameBrand.set(
                `${row.categoryId}::${normalizeName(parsed.productName)}::${parsed.brand?.toLowerCase() ?? ""}`,
                createdProduct,
              );
            }

            const nextAvailabilityStatus: OfferAvailabilityStatus | null =
              parsed.availabilityProvided
                ? (parsed.availabilityStatus ?? "UNKNOWN")
                : null;
            const nextAvailabilityQuantity =
              nextAvailabilityStatus !== null
                ? normalizeAvailabilityQuantity(
                    nextAvailabilityStatus,
                    parsed.availabilityQuantity,
                  )
                : null;
            const nextAvailabilityUpdatedAt =
              nextAvailabilityStatus !== null &&
              nextAvailabilityStatus !== "UNKNOWN"
                ? new Date()
                : null;

            let previousAvailabilityStatus: OfferAvailabilityStatus | null =
              null;
            let previousAvailabilityQuantity: number | null = null;
            if (nextAvailabilityStatus !== null) {
              const [existingOffer] = await tx
                .select({
                  availabilityStatus: supplierOffers.availabilityStatus,
                  availabilityQuantity: supplierOffers.availabilityQuantity,
                })
                .from(supplierOffers)
                .where(
                  and(
                    eq(
                      supplierOffers.supplierOrganizationId,
                      job.supplierOrganizationId,
                    ),
                    eq(supplierOffers.productId, productId),
                    eq(supplierOffers.packUnit, parsed.packUnit),
                    sql`${supplierOffers.packQuantity} = ${String(parsed.packQuantity)}::numeric(12,3)`,
                  ),
                )
                .limit(1);
              if (existingOffer) {
                previousAvailabilityStatus = existingOffer.availabilityStatus;
                previousAvailabilityQuantity =
                  existingOffer.availabilityQuantity;
              }
            }

            const [upsertedOffer] = await tx
              .insert(supplierOffers)
              .values({
                supplierOrganizationId: job.supplierOrganizationId,
                productId,
                sku: parsed.sku,
                priceMode: parsed.priceMode,
                referencePriceCents: parsed.referencePriceCents,
                packUnit: parsed.packUnit,
                packQuantity: String(parsed.packQuantity),
                minOrderQuantity: parsed.minOrderQuantity,
                isActive: parsed.isActive ?? true,
                ...(nextAvailabilityStatus !== null
                  ? {
                      availabilityStatus: nextAvailabilityStatus,
                      availabilityQuantity: nextAvailabilityQuantity,
                      availabilityUpdatedAt: nextAvailabilityUpdatedAt,
                      availabilitySource,
                    }
                  : {}),
              })
              .onConflictDoUpdate({
                target: [
                  supplierOffers.supplierOrganizationId,
                  supplierOffers.productId,
                  supplierOffers.packUnit,
                  supplierOffers.packQuantity,
                ],
                set: {
                  sku: parsed.sku,
                  priceMode: parsed.priceMode,
                  referencePriceCents: parsed.referencePriceCents,
                  minOrderQuantity: parsed.minOrderQuantity,
                  ...(parsed.isActive !== null
                    ? { isActive: parsed.isActive }
                    : {}),
                  ...(nextAvailabilityStatus !== null
                    ? {
                        availabilityStatus: nextAvailabilityStatus,
                        availabilityQuantity: nextAvailabilityQuantity,
                        availabilityUpdatedAt: nextAvailabilityUpdatedAt,
                        availabilitySource,
                      }
                    : {}),
                  updatedAt: sql`now()`,
                },
              })
              .returning({
                id: supplierOffers.id,
                isActive: supplierOffers.isActive,
                packQuantity: supplierOffers.packQuantity,
              });

            if (nextAvailabilityStatus !== null) {
              await tx.insert(supplierOfferAvailabilityHistory).values({
                offerId: upsertedOffer.id,
                supplierOrganizationId: job.supplierOrganizationId,
                actorUserId,
                previousStatus: previousAvailabilityStatus,
                status: nextAvailabilityStatus,
                previousQuantity: previousAvailabilityQuantity,
                quantity: nextAvailabilityQuantity,
                source: availabilitySource,
                note: null,
              });
            }

            if (parsed.priceMode === "ON_QUOTE" || parsed.tiersProvided) {
              await tx
                .delete(supplierOfferPriceTiers)
                .where(eq(supplierOfferPriceTiers.offerId, upsertedOffer.id));
            }
            if (
              parsed.priceMode === "PUBLIC_PRICE" &&
              parsed.tiers.length > 0
            ) {
              await tx.insert(supplierOfferPriceTiers).values(
                parsed.tiers.map((tier) => ({
                  offerId: upsertedOffer.id,
                  minQuantity: tier.minQuantity,
                  maxQuantity: tier.maxQuantity,
                  unitPriceCents: tier.unitPriceCents,
                })),
              );
            }

            if (upsertedOffer.isActive && parsed.priceMode === "PUBLIC_PRICE") {
              const snapshotTiers = parsed.tiersProvided
                ? parsed.tiers
                : await tx
                    .select({
                      minQuantity: supplierOfferPriceTiers.minQuantity,
                      maxQuantity: supplierOfferPriceTiers.maxQuantity,
                      unitPriceCents: supplierOfferPriceTiers.unitPriceCents,
                    })
                    .from(supplierOfferPriceTiers)
                    .where(
                      eq(supplierOfferPriceTiers.offerId, upsertedOffer.id),
                    );
              await recordPublicOfferPriceSnapshots(tx, {
                offerId: upsertedOffer.id,
                productId,
                supplierOrganizationId: job.supplierOrganizationId,
                baseUnit: productBaseUnit,
                packUnit: parsed.packUnit,
                packQuantity: Number(upsertedOffer.packQuantity),
                minOrderQuantity: parsed.minOrderQuantity,
                referencePriceCents: parsed.referencePriceCents,
                tiers: snapshotTiers,
              });
            }

            await tx
              .insert(ingestionJobItems)
              .values({
                jobId: job.id,
                supplierOrganizationId: job.supplierOrganizationId,
                rowNumber: row.rowNumber,
                dedupeKey: row.dedupeKey,
                status: "PUBLISHED",
                action: row.action,
                sku: parsed.sku,
                productName: row.productName,
                categorySlug: parsed.categorySlug,
                canonicalProductId: productId,
                offerId: upsertedOffer.id,
                rawData: row.rawData,
                errors: [],
              })
              .onConflictDoUpdate({
                target: [ingestionJobItems.jobId, ingestionJobItems.rowNumber],
                set: {
                  dedupeKey: row.dedupeKey,
                  status: "PUBLISHED",
                  action: row.action,
                  sku: parsed.sku,
                  productName: row.productName,
                  categorySlug: parsed.categorySlug,
                  canonicalProductId: productId,
                  offerId: upsertedOffer.id,
                  rawData: row.rawData,
                  errors: [],
                  updatedAt: new Date(),
                },
              });

            return {
              createdProduct,
              duplicate: false,
              offerKey: `${productId}::${parsed.packUnit}::${parsed.packQuantity}`,
            };
          },
        );

        if (publishResult.duplicate) {
          validRows--;
          duplicateRows++;
          continue;
        }
        if (publishResult.offerKey) {
          batchPublishedOfferKeys.add(publishResult.offerKey);
        }
        if (publishResult.createdProduct) {
          createdProducts++;
          indexProduct(
            row.categoryId!,
            parsed.productName,
            publishResult.createdProduct,
          );
        }
        upsertedOffers++;
        publishedRows++;
      } catch (rowErr) {
        errorRows++;
        validRows--;
        const dbError = [
          rowErr instanceof IngestionError
            ? rowErr.message
            : "Não foi possível gravar esta linha no banco de dados. Verifique os dados informados.",
        ];
        await withTenant(tenant, "company:read", async (tx) => {
          await tx
            .insert(ingestionJobItems)
            .values({
              jobId: job.id,
              supplierOrganizationId: job.supplierOrganizationId,
              rowNumber: row.rowNumber,
              dedupeKey: row.dedupeKey,
              status: "ERROR",
              action: "none",
              sku: row.sku,
              productName: row.productName,
              categorySlug: row.categorySlug,
              rawData: row.rawData,
              errors: dbError,
            })
            .onConflictDoUpdate({
              target: [ingestionJobItems.jobId, ingestionJobItems.rowNumber],
              set: {
                status: "ERROR",
                action: "none",
                errors: dbError,
                updatedAt: new Date(),
              },
            });
        });
      }
    }

    const finalStatus: IngestionJobRecord["status"] =
      errorRows === 0
        ? "COMPLETED"
        : publishedRows > 0
          ? "PARTIAL_FAILURE"
          : "FAILED";
    const finalStage: IngestionJobRecord["stage"] =
      finalStatus === "FAILED" ? "FAILED" : "COMPLETED";
    const finishedAt = new Date();
    const errorSummary =
      errorRows > 0
        ? `${errorRows} linha(s) com erro${duplicateRows > 0 ? `, ${duplicateRows} duplicada(s)` : ""}.`
        : duplicateRows > 0
          ? `${duplicateRows} linha(s) duplicada(s) ignorada(s).`
          : null;

    stageHistory = appendStage(stageHistory, finalStage);

    const updatedJob = await withTenant(tenant, "company:read", async (tx) => {
      const [saved] = await tx
        .update(ingestionJobs)
        .set({
          status: finalStatus,
          stage: finalStage,
          stageHistory,
          totalRows: evaluatedRows.length,
          processedRows,
          validRows,
          publishedRows,
          createdProducts,
          upsertedOffers,
          duplicateRows,
          errorRows,
          errorSummary,
          finishedAt,
          updatedAt: finishedAt,
        })
        .where(eq(ingestionJobs.id, job.id))
        .returning();
      return saved;
    });

    await recordAuditEvent(db, {
      organizationId: job.supplierOrganizationId,
      actorUserId,
      action: "ingestion.job_finished",
      entityType: "ingestion_job",
      entityId: job.id,
      correlationId,
      outcome: finalStatus === "FAILED" ? "FAILURE" : "SUCCESS",
      source: "WORKER",
      metadata: {
        status: finalStatus,
        sourceType: job.sourceType,
        totalRows: evaluatedRows.length,
        publishedRows,
        createdProducts,
        upsertedOffers,
        duplicateRows,
        errorRows,
      },
    });

    logger.info(
      "ingestion.job.finished",
      {
        jobId: job.id,
        supplierOrganizationId: job.supplierOrganizationId,
        status: finalStatus,
        totalRows: evaluatedRows.length,
        publishedRows,
        duplicateRows,
        errorRows,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
      },
      correlationId,
    );

    return updatedJob;
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    const finishedAt = new Date();
    const safeReason =
      error instanceof IngestionError ||
      error instanceof XlsxError ||
      error instanceof StorageError
        ? error.message
        : sanitizeOperationalError(error);
    stageHistory = appendStage(stageHistory, "FAILED");

    await db
      .update(ingestionJobs)
      .set({
        status: "FAILED",
        stage: "FAILED",
        stageHistory,
        errorSummary: safeReason,
        finishedAt,
        updatedAt: finishedAt,
      })
      .where(eq(ingestionJobs.id, job.id));

    logger.error(
      "ingestion.job.failed",
      {
        jobId: job.id,
        supplierOrganizationId: job.supplierOrganizationId,
        reason: safeReason,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
      },
      correlationId,
    );

    throw error;
  }
}

function escapeCsvCell(value: string): string {
  const safe = neutralizeSpreadsheetFormula(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function reprocessIngestionJob(
  db: Database,
  params: {
    supplierOrganizationId: string;
    actorUserId: string;
    jobId: string;
    rowOverrides?: Record<string, Record<string, string>>;
    columnMap?: Record<string, string>;
    correlationId?: string;
  },
): Promise<{ job: IngestionJobRecord; deduplicated: boolean }> {
  const correlationId =
    params.correlationId ?? getCurrentCorrelationId() ?? resolveCorrelationId();

  const original = await withTenant(
    {
      organizationId: params.supplierOrganizationId,
      userId: params.actorUserId,
    },
    "company:read",
    async (tx) => {
      const [job] = await tx
        .select()
        .from(ingestionJobs)
        .where(
          and(
            eq(ingestionJobs.id, params.jobId),
            eq(
              ingestionJobs.supplierOrganizationId,
              params.supplierOrganizationId,
            ),
          ),
        )
        .limit(1);
      if (!job) {
        throw new IngestionError(
          "JOB_NOT_FOUND",
          "Job de ingestão não encontrado.",
          404,
        );
      }
      if (job.status === "QUEUED" || job.status === "RUNNING") {
        throw new IngestionError(
          "JOB_IN_PROGRESS",
          "Aguarde o término do job atual antes de reprocessar.",
          409,
        );
      }

      const failedItems = await tx
        .select()
        .from(ingestionJobItems)
        .where(
          and(
            eq(ingestionJobItems.jobId, job.id),
            inArray(ingestionJobItems.status, ["ERROR"]),
          ),
        )
        .orderBy(asc(ingestionJobItems.rowNumber));

      await tx
        .update(ingestionJobs)
        .set({
          reprocessCount: sql`${ingestionJobs.reprocessCount} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, job.id));

      return { job, failedItems };
    },
  );

  // Case 1: Reprocess with updated columnMap on the original stored file (e.g. invalid mapping fix)
  if (
    params.columnMap &&
    Object.keys(params.columnMap).length > 0 &&
    (!params.rowOverrides || Object.keys(params.rowOverrides).length === 0) &&
    original.job.storageObjectId
  ) {
    const [storageObj] = await db
      .select()
      .from(privateStorageObjects)
      .where(
        and(
          eq(privateStorageObjects.id, original.job.storageObjectId),
          eq(
            privateStorageObjects.organizationId,
            params.supplierOrganizationId,
          ),
        ),
      )
      .limit(1);
    if (storageObj) {
      const originalBytes = await readStoredObjectKey(storageObj.key);
      return enqueueCatalogIngestionJob(db, {
        supplierOrganizationId: params.supplierOrganizationId,
        actorUserId: params.actorUserId,
        sourceType: original.job.sourceType,
        filename: original.job.sourceFilename,
        bytes: originalBytes,
        sheetName: original.job.sheetName,
        mappingId: original.job.mappingId,
        columnMap: params.columnMap,
        allowDuplicate: true,
        parentJobId: original.job.id,
        correlationId,
      });
    }
  }

  if (original.failedItems.length === 0) {
    throw new IngestionError(
      "NO_FAILED_ITEMS",
      "Este job não possui linhas com erro para reprocessamento.",
      422,
    );
  }

  const overrides = params.rowOverrides ?? {};
  const mergedRows: Record<string, string>[] = [];
  let skippedFormulaRows = 0;

  for (const item of original.failedItems) {
    const rowOverride = overrides[String(item.rowNumber)] ?? {};
    const hadFormulaError = item.errors.some((e) => /fórmula/i.test(e));
    if (hadFormulaError && Object.keys(rowOverride).length === 0) {
      skippedFormulaRows++;
      continue;
    }
    mergedRows.push({ ...item.rawData, ...rowOverride });
  }

  if (mergedRows.length === 0) {
    throw new IngestionError(
      "FORMULA_CORRECTION_REQUIRED",
      skippedFormulaRows > 0
        ? "As linhas rejeitadas por conter fórmula exigem correção explícita antes de reprocessar."
        : "Não há linhas elegíveis para reprocessamento neste job.",
      422,
    );
  }

  const headerSet = new Set<string>();
  for (const row of mergedRows) {
    for (const key of Object.keys(row)) {
      if (key.trim()) headerSet.add(key.trim());
    }
  }
  const headers = Array.from(headerSet);
  const csvLines = [
    headers.map(escapeCsvCell).join(","),
    ...mergedRows.map((row) =>
      headers.map((h) => escapeCsvCell(row[h] ?? "")).join(","),
    ),
  ];
  const csvBytes = new TextEncoder().encode(csvLines.join("\n"));

  return enqueueCatalogIngestionJob(db, {
    supplierOrganizationId: params.supplierOrganizationId,
    actorUserId: params.actorUserId,
    sourceType: "CSV",
    filename: `reprocess-${original.job.id.slice(0, 8)}.csv`,
    bytes: csvBytes,
    columnMap: params.columnMap ?? {},
    allowDuplicate: true,
    parentJobId: original.job.id,
    correlationId,
  });
}

export async function listIngestionJobs(
  db: Database | Transaction,
  supplierOrganizationId: string,
  limit = 20,
): Promise<IngestionJobRecord[]> {
  return db
    .select()
    .from(ingestionJobs)
    .where(eq(ingestionJobs.supplierOrganizationId, supplierOrganizationId))
    .orderBy(desc(ingestionJobs.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export async function getIngestionJobDetail(
  db: Database | Transaction,
  supplierOrganizationId: string,
  jobId: string,
  options: {
    status?: IngestionJobItemRecord["status"] | null;
    limit?: number;
  } = {},
): Promise<{
  job: IngestionJobRecord;
  items: IngestionJobItemRecord[];
} | null> {
  const [job] = await db
    .select()
    .from(ingestionJobs)
    .where(
      and(
        eq(ingestionJobs.id, jobId),
        eq(ingestionJobs.supplierOrganizationId, supplierOrganizationId),
      ),
    )
    .limit(1);

  if (!job) return null;

  const conditions = [
    eq(ingestionJobItems.jobId, job.id),
    eq(ingestionJobItems.supplierOrganizationId, supplierOrganizationId),
  ];
  if (options.status) {
    conditions.push(eq(ingestionJobItems.status, options.status));
  }

  const items = await db
    .select()
    .from(ingestionJobItems)
    .where(and(...conditions))
    .orderBy(asc(ingestionJobItems.rowNumber))
    .limit(Math.min(Math.max(options.limit ?? 200, 1), 1000));

  return { job, items };
}
