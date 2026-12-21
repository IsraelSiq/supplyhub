import { and, eq, sql } from "drizzle-orm";
import type { Transaction } from "@/modules/auth-orgs/session";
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
  coerceAndValidateCsvAttributes,
  validateProductAttributesDetailed,
  type ProductAttributes,
} from "./attribute-validation";
import {
  normalizeAvailabilityQuantity,
  OFFER_AVAILABILITY_STATUSES,
  type OfferAvailabilityStatus,
} from "./availability";
import { CatalogError } from "./errors";
import { validatePriceTiers, type PriceTier } from "./price-tiers";
import { MAX_PG_INT32 } from "./schemas";
import { restoreNeutralizedSpreadsheetFormula } from "./spreadsheet-safety";
import {
  BASE_UNITS,
  formatPackLabel,
  normalizeUnitPriceCents,
  type BaseUnit,
} from "./units";
import { recordPublicOfferPriceSnapshots } from "@/modules/price-history/recording";

const MAX_PRICE_CENTS = MAX_PG_INT32;
const PRICE_LIMIT = "R$ 21.474.836,47";

export const CSV_TEMPLATE = [
  "sku,product_name,brand,category_slug,gtin_ean,ncm,base_unit,pack_unit,pack_quantity,price_mode,reference_price,min_order_quantity,tiers,restricted",
  'VS-LUVA-G,Luva de procedimento nitrílica G,SafeHand,uso-clinico,7891234567001,40151900,UN,CX,100,PUBLIC_PRICE,52.90,1,"1-9:52.90|10-49:48.90|50+:45.00",false',
  "VS-SER-10,Seringa descartável 10 ml,MedPlus,uso-clinico,,90183119,UN,CX,100,ON_QUOTE,,2,,false",
].join("\n");

export type CsvParsedOfferRow = {
  rowNumber: number;
  sku: string | null;
  productId: string | null;
  productName: string;
  brand: string | null;
  segmentSlug: string | null;
  categorySlug: string | null;
  gtinEan: string | null;
  ncm: string | null;
  baseUnit: BaseUnit;
  baseUnitProvided: boolean;
  packUnit: string;
  packQuantity: number;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents: number | null;
  minOrderQuantity: number;
  tiers: PriceTier[];
  tiersProvided: boolean;
  restricted: boolean;
  isActive: boolean | null;
  rawAttributes: Record<string, string | number | boolean>;
  availabilityStatus: OfferAvailabilityStatus | null;
  availabilityQuantity: number | null;
  availabilityProvided: boolean;
  packLabel: string;
  normalizedUnitPriceCents: number | null;
};

export type CsvImportRowReport = {
  rowNumber: number;
  status: "valid" | "imported" | "error";
  action: "create_product_and_offer" | "upsert_offer" | "none";
  sku: string | null;
  productName: string;
  categorySlug: string | null;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE" | null;
  packLabel: string | null;
  normalizedUnitPriceCents: number | null;
  errors: string[];
};

export type CsvImportReport = {
  dryRun: boolean;
  delimiter: "," | ";";
  totalRows: number;
  validRows: number;
  importedRows: number;
  errorRows: number;
  createdProducts: number;
  upsertedOffers: number;
  rows: CsvImportRowReport[];
};

const BASE_UNIT_SET = new Set<string>(BASE_UNITS);

const HEADER_ALIASES: Record<string, string> = {
  sku: "sku",
  codigo: "sku",
  product_id: "product_id",
  canonical_product_id: "product_id",
  product_name: "product_name",
  nome: "product_name",
  produto: "product_name",
  name: "product_name",
  brand: "brand",
  marca: "brand",
  segment_slug: "segment_slug",
  segmento: "segment_slug",
  segmento_slug: "segment_slug",
  category_slug: "category_slug",
  categoria: "category_slug",
  categoria_slug: "category_slug",
  gtin_ean: "gtin_ean",
  ean: "gtin_ean",
  gtin: "gtin_ean",
  ncm: "ncm",
  base_unit: "base_unit",
  unidade_base: "base_unit",
  pack_unit: "pack_unit",
  embalagem: "pack_unit",
  unidade_embalagem: "pack_unit",
  pack_quantity: "pack_quantity",
  qtd_embalagem: "pack_quantity",
  fator_conversao: "pack_quantity",
  price_mode: "price_mode",
  modo_preco: "price_mode",
  reference_price: "reference_price",
  preco_referencia: "reference_price",
  preco: "reference_price",
  reference_price_cents: "reference_price_cents",
  min_order_quantity: "min_order_quantity",
  pedido_minimo_qtd: "min_order_quantity",
  qtd_minima: "min_order_quantity",
  tiers: "tiers",
  faixas: "tiers",
  faixas_preco: "tiers",
  restricted: "restricted",
  venda_restrita: "restricted",
  is_active: "is_active",
  active: "is_active",
  ativa: "is_active",
  ativo: "is_active",
  attributes: "attributes",
  atributos: "attributes",
  availability_status: "availability_status",
  disponibilidade: "availability_status",
  status_disponibilidade: "availability_status",
  availability_quantity: "availability_quantity",
  quantidade_disponivel: "availability_quantity",
  qtd_disponivel: "availability_quantity",
};

export const CATALOG_IMPORT_TARGET_FIELDS = [
  "sku",
  "product_id",
  "product_name",
  "brand",
  "segment_slug",
  "category_slug",
  "gtin_ean",
  "ncm",
  "base_unit",
  "pack_unit",
  "pack_quantity",
  "price_mode",
  "reference_price",
  "reference_price_cents",
  "min_order_quantity",
  "tiers",
  "restricted",
  "is_active",
  "attributes",
  "availability_status",
  "availability_quantity",
] as const;

export type CatalogImportTargetField =
  (typeof CATALOG_IMPORT_TARGET_FIELDS)[number] | `attr.${string}`;

const AVAILABILITY_STATUS_SET = new Set<string>(OFFER_AVAILABILITY_STATUSES);

export function normalizeCatalogImportHeader(raw: string): string {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  const attrMatch = /^(?:attr[._])([a-zA-Z][a-zA-Z0-9_]*)$/.exec(trimmed);
  if (attrMatch) {
    return `attr.${attrMatch[1]}`;
  }
  const clean = trimmed
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return HEADER_ALIASES[clean] ?? clean;
}

function normalizeHeaderKey(raw: string): string {
  return normalizeCatalogImportHeader(raw);
}

export function detectCsvDelimiter(csvText: string): "," | ";" {
  const firstLine = csvText.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commas++;
      if (ch === ";") semicolons++;
    }
  }
  return semicolons > commas ? ";" : ",";
}

/**
 * RFC 4180 CSV parser supporting quoted values, escaped quotes (""),
 * UTF-8 BOM, CRLF/LF, and comma or semicolon delimiters.
 */
export function parseCsvMatrix(
  csvText: string,
  delimiter?: "," | ";",
): {
  delimiter: "," | ";";
  rows: Array<{ rowNumber: number; cells: string[] }>;
} {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const sep = delimiter ?? detectCsvDelimiter(cleaned);

  const rows: Array<{ rowNumber: number; cells: string[] }> = [];
  let currentCells: string[] = [];
  let field = "";
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") lineNumber++;
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      currentCells.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") {
        i++;
      }
      currentCells.push(field.trim());
      if (currentCells.some((cell) => cell.length > 0)) {
        rows.push({ rowNumber: rowStartLine, cells: currentCells });
      }
      currentCells = [];
      field = "";
      lineNumber++;
      rowStartLine = lineNumber;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new CatalogError(
      "MALFORMED_CSV",
      "CSV malformado: aspas sem fechamento.",
      400,
    );
  }

  currentCells.push(field.trim());
  if (currentCells.some((cell) => cell.length > 0)) {
    rows.push({ rowNumber: rowStartLine, cells: currentCells });
  }

  return { delimiter: sep, rows };
}

function parseLocaleNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(/^R\$\s*/i, "");
  if (!trimmed) return null;
  // Support both "1.234,56" (PT-BR) and "1234.56" (US).
  const normalized =
    trimmed.includes(",") && trimmed.includes(".")
      ? trimmed.replace(/\./g, "").replace(",", ".")
      : trimmed.includes(",")
        ? trimmed.replace(",", ".")
        : trimmed;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBrlToCents(raw: string): number | null {
  const value = parseLocaleNumber(raw);
  if (value === null || value < 0) return null;
  return Math.round(value * 100);
}

/**
 * Parses volume tiers formatted as "1-9:24.90|10-49:22.90|50+:20.90".
 */
export function parseTiersString(raw: string): {
  tiers: PriceTier[];
  errors: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed) return { tiers: [], errors: [] };

  const segments = trimmed
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  const tiers: PriceTier[] = [];
  const errors: string[] = [];

  for (const seg of segments) {
    const [rangePart, pricePart] = seg.split(":").map((p) => p?.trim() ?? "");
    if (!rangePart || !pricePart) {
      errors.push(
        `Faixa inválida "${seg}". Use o formato "1-9:24.90|10-49:22.90|50+:20.90".`,
      );
      continue;
    }

    let minQuantity: number;
    let maxQuantity: number | null;

    if (rangePart.endsWith("+")) {
      minQuantity = Number(rangePart.slice(0, -1));
      maxQuantity = null;
    } else if (rangePart.includes("-")) {
      const [minStr, maxStr] = rangePart.split("-");
      minQuantity = Number(minStr);
      maxQuantity = Number(maxStr);
    } else {
      minQuantity = Number(rangePart);
      maxQuantity = minQuantity;
    }

    const cents = parseBrlToCents(pricePart);
    if (cents !== null && cents > MAX_PRICE_CENTS) {
      errors.push(`Preço da faixa "${seg}" excede o máximo de ${PRICE_LIMIT}.`);
      continue;
    }
    if (
      (Number.isInteger(minQuantity) && minQuantity > MAX_PG_INT32) ||
      (maxQuantity !== null &&
        Number.isInteger(maxQuantity) &&
        maxQuantity > MAX_PG_INT32)
    ) {
      errors.push(
        `Quantidade da faixa "${seg}" excede o máximo de ${MAX_PG_INT32}.`,
      );
      continue;
    }
    if (
      !Number.isInteger(minQuantity) ||
      minQuantity < 1 ||
      (maxQuantity !== null &&
        (!Number.isInteger(maxQuantity) || maxQuantity < minQuantity)) ||
      cents === null
    ) {
      errors.push(`Faixa inválida "${seg}".`);
      continue;
    }

    tiers.push({ minQuantity, maxQuantity, unitPriceCents: cents });
  }

  errors.push(...validatePriceTiers(tiers));
  return { tiers, errors };
}

function parseBooleanFlag(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return ["true", "1", "sim", "s", "yes", "y"].includes(lower);
}

type CsvOfferLookup = Pick<
  CsvParsedOfferRow,
  | "productId"
  | "productName"
  | "brand"
  | "segmentSlug"
  | "categorySlug"
  | "gtinEan"
  | "baseUnit"
  | "baseUnitProvided"
  | "packUnit"
  | "packQuantity"
>;

export type CatalogMatrixInputRow = {
  rowNumber: number;
  cells: string[];
  extraErrors?: string[];
};

export type CatalogMatrixValidatedRow = {
  rowNumber: number;
  report: CsvImportRowReport;
} & ({ data: CsvParsedOfferRow } | { data: null; lookup: CsvOfferLookup });

export function validateCatalogMatrix(
  rawHeaders: string[],
  dataRows: CatalogMatrixInputRow[],
): CatalogMatrixValidatedRow[] {
  const headers = rawHeaders.map(normalizeHeaderKey);
  const tiersIndex = headers.lastIndexOf("tiers");

  return dataRows.map(({ rowNumber, cells, extraErrors }) => {
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (header) {
        record[header] = restoreNeutralizedSpreadsheetFormula(cells[idx] ?? "");
      }
    });

    const errors: string[] = [...(extraErrors ?? [])];
    if (cells.length > headers.length) {
      errors.push(
        `Linha possui mais colunas (${cells.length}) do que o cabeçalho (${headers.length}). Verifique vírgulas/ponto-e-vírgula ou aspas.`,
      );
    }

    const sku = record.sku?.trim() || null;
    const productIdRaw = record.product_id?.trim() || "";
    const productId = productIdRaw ? productIdRaw.toLowerCase() : null;
    const productName = record.product_name?.trim() || "";
    const brand = record.brand?.trim() || null;
    const segmentSlug = record.segment_slug?.trim().toLowerCase() || null;
    const categorySlug = record.category_slug?.trim().toLowerCase() || null;
    const gtinEanRaw = record.gtin_ean?.replace(/\D/g, "") || "";
    const gtinEan = gtinEanRaw || null;
    const ncmRaw = record.ncm?.replace(/\D/g, "") || "";
    const ncm = ncmRaw || null;

    if (sku && sku.length > 64) {
      errors.push("sku deve ter no máximo 64 caracteres.");
    }
    if (
      productId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        productId,
      )
    ) {
      errors.push("product_id deve ser um UUID válido.");
    }
    if (productName.length > 240) {
      errors.push("product_name deve ter no máximo 240 caracteres.");
    }
    if (brand && brand.length > 120) {
      errors.push("brand deve ter no máximo 120 caracteres.");
    }

    if (!productName && !gtinEan) {
      errors.push("Informe product_name ou gtin_ean.");
    }
    if (gtinEan && (gtinEan.length < 8 || gtinEan.length > 14)) {
      errors.push("gtin_ean deve ter entre 8 e 14 dígitos.");
    }
    if (ncm && ncm.length !== 8) {
      errors.push("ncm deve ter exatamente 8 dígitos.");
    }

    const baseUnitProvided = Boolean(record.base_unit?.trim());
    const baseUnitRaw = (record.base_unit || "UN").trim().toUpperCase();
    if (!BASE_UNIT_SET.has(baseUnitRaw)) {
      errors.push(
        `base_unit "${baseUnitRaw}" inválido. Use: ${BASE_UNITS.join(", ")}.`,
      );
    }
    const baseUnit = (
      BASE_UNIT_SET.has(baseUnitRaw) ? baseUnitRaw : "UN"
    ) as BaseUnit;

    const packUnit = (record.pack_unit || baseUnit).trim().toUpperCase();
    if (packUnit.length > 32) {
      errors.push("pack_unit deve ter no máximo 32 caracteres.");
    }
    const packQuantity = parseLocaleNumber(record.pack_quantity || "1");
    if (packQuantity === null || packQuantity < 0.001) {
      errors.push("pack_quantity deve ser um número >= 0,001.");
    }

    const minOrderRaw = record.min_order_quantity || "1";
    const minOrderQuantity = Number(minOrderRaw);
    if (!Number.isInteger(minOrderQuantity) || minOrderQuantity < 1) {
      errors.push("min_order_quantity deve ser um inteiro >= 1.");
    } else if (minOrderQuantity > MAX_PG_INT32) {
      errors.push(`min_order_quantity excede o máximo de ${MAX_PG_INT32}.`);
    }

    let referencePriceCents: number | null = null;
    if (record.reference_price_cents) {
      const cents = Number(record.reference_price_cents);
      if (!Number.isInteger(cents) || cents < 0) {
        errors.push("reference_price_cents deve ser um inteiro >= 0.");
      } else if (cents > MAX_PRICE_CENTS) {
        errors.push(
          `reference_price_cents excede o máximo de ${MAX_PRICE_CENTS} centavos.`,
        );
      } else {
        referencePriceCents = cents;
      }
    } else if (record.reference_price) {
      const cents = parseBrlToCents(record.reference_price);
      if (cents === null) {
        errors.push(`reference_price inválido ("${record.reference_price}").`);
      } else if (cents > MAX_PRICE_CENTS) {
        errors.push(`reference_price excede o máximo de ${PRICE_LIMIT}.`);
      } else {
        referencePriceCents = cents;
      }
    }

    const { tiers, errors: tierErrors } = parseTiersString(record.tiers || "");
    errors.push(...tierErrors);

    const priceModeRaw = record.price_mode?.trim().toUpperCase() || "";
    let priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
    if (!priceModeRaw) {
      priceMode =
        referencePriceCents !== null || tiers.length > 0
          ? "PUBLIC_PRICE"
          : "ON_QUOTE";
    } else if (priceModeRaw === "PUBLIC_PRICE" || priceModeRaw === "ON_QUOTE") {
      priceMode = priceModeRaw;
    } else {
      errors.push(
        `price_mode "${priceModeRaw}" inválido. Use PUBLIC_PRICE ou ON_QUOTE.`,
      );
      priceMode = "ON_QUOTE";
    }

    if (
      priceMode === "PUBLIC_PRICE" &&
      referencePriceCents === null &&
      tiers.length === 0
    ) {
      errors.push(
        "Ofertas PUBLIC_PRICE exigem reference_price ou faixas em tiers.",
      );
    }

    const isActiveRaw = record.is_active?.trim().toLowerCase() || "";
    let isActive: boolean | null = null;
    if (isActiveRaw) {
      if (["true", "1", "sim", "s", "yes", "y"].includes(isActiveRaw)) {
        isActive = true;
      } else if (
        ["false", "0", "nao", "não", "n", "no"].includes(isActiveRaw)
      ) {
        isActive = false;
      } else {
        errors.push(
          `is_active inválido ("${record.is_active}"). Use true ou false.`,
        );
      }
    }

    const restricted = parseBooleanFlag(record.restricted || "");

    const rawAttributes: Record<string, string | number | boolean> = {};
    if (record.attributes?.trim()) {
      try {
        const parsedAttrs = JSON.parse(record.attributes);
        if (
          parsedAttrs &&
          typeof parsedAttrs === "object" &&
          !Array.isArray(parsedAttrs)
        ) {
          for (const [k, v] of Object.entries(parsedAttrs)) {
            if (
              typeof v === "string" ||
              (typeof v === "number" && Number.isFinite(v)) ||
              typeof v === "boolean"
            ) {
              rawAttributes[k] = v;
            } else {
              errors.push(
                `Atributo "${k}" possui valor JSON inválido (use texto, número ou booleano).`,
              );
            }
          }
        } else {
          errors.push("attributes deve ser um objeto JSON válido.");
        }
      } catch {
        errors.push("attributes contém JSON inválido.");
      }
    }
    for (const [headerKey, val] of Object.entries(record)) {
      if (headerKey.startsWith("attr.") && val.trim().length > 0) {
        rawAttributes[headerKey.slice("attr.".length)] = val.trim();
      }
    }

    const availStatusRaw =
      record.availability_status?.trim().toUpperCase() || "";
    const availQtyRaw = record.availability_quantity?.trim() || "";
    let availabilityStatus: OfferAvailabilityStatus | null = null;
    let availabilityQuantity: number | null = null;
    const availabilityProvided = Boolean(availStatusRaw || availQtyRaw);
    if (availStatusRaw) {
      if (AVAILABILITY_STATUS_SET.has(availStatusRaw)) {
        availabilityStatus = availStatusRaw as OfferAvailabilityStatus;
      } else {
        errors.push(
          `availability_status "${availStatusRaw}" inválido. Use: ${OFFER_AVAILABILITY_STATUSES.join(", ")}.`,
        );
      }
    }
    if (availQtyRaw) {
      const qtyNum = Number(availQtyRaw);
      if (!Number.isInteger(qtyNum) || qtyNum < 0) {
        errors.push("availability_quantity deve ser um inteiro >= 0.");
      } else if (qtyNum > MAX_PG_INT32) {
        errors.push(
          `availability_quantity excede o máximo de ${MAX_PG_INT32}.`,
        );
      } else {
        availabilityQuantity = qtyNum;
      }
    }
    if (
      availabilityQuantity !== null &&
      availabilityStatus === null &&
      !availStatusRaw
    ) {
      availabilityStatus =
        availabilityQuantity > 0 ? "AVAILABLE" : "UNAVAILABLE";
    }
    if (
      (availabilityStatus === "AVAILABLE" ||
        availabilityStatus === "LIMITED") &&
      availabilityQuantity === 0
    ) {
      errors.push(
        "availability_quantity deve ser maior que zero para disponibilidade AVAILABLE ou LIMITED.",
      );
    }

    const safePackQty = packQuantity && packQuantity > 0 ? packQuantity : 1;
    const lookup: CsvOfferLookup = {
      productId,
      productName,
      brand,
      segmentSlug,
      categorySlug,
      gtinEan,
      baseUnit,
      baseUnitProvided,
      packUnit,
      packQuantity: safePackQty,
    };
    const packLabel = formatPackLabel(packUnit, safePackQty, baseUnit);
    const effectivePrice =
      priceMode === "PUBLIC_PRICE"
        ? (referencePriceCents ?? tiers[0]?.unitPriceCents ?? null)
        : null;
    const normalizedUnitPriceCents =
      effectivePrice !== null
        ? normalizeUnitPriceCents(effectivePrice, safePackQty)
        : null;

    if (errors.length > 0) {
      return {
        rowNumber,
        data: null,
        lookup,
        report: {
          rowNumber,
          status: "error" as const,
          action: "none" as const,
          sku,
          productName: productName || gtinEan || "(sem nome)",
          categorySlug,
          priceMode,
          packLabel,
          normalizedUnitPriceCents,
          errors,
        },
      };
    }

    const data: CsvParsedOfferRow = {
      ...lookup,
      rowNumber,
      sku,
      ncm,
      priceMode,
      referencePriceCents:
        priceMode === "ON_QUOTE" ? null : referencePriceCents,
      minOrderQuantity,
      tiers: priceMode === "ON_QUOTE" ? [] : tiers,
      tiersProvided: tiersIndex >= 0 && tiersIndex < cells.length,
      restricted,
      isActive,
      rawAttributes,
      availabilityStatus,
      availabilityQuantity,
      availabilityProvided,
      packLabel,
      normalizedUnitPriceCents,
    };

    return {
      rowNumber,
      data,
      report: {
        rowNumber,
        status: "valid" as const,
        action: "upsert_offer" as const,
        sku,
        productName: productName || gtinEan || "",
        categorySlug,
        priceMode,
        packLabel,
        normalizedUnitPriceCents,
        errors: [],
      },
    };
  });
}

export function validateCatalogCsv(csvText: string): {
  delimiter: "," | ";";
  parsedRows: CatalogMatrixValidatedRow[];
} {
  const { delimiter, rows } = parseCsvMatrix(csvText);
  if (rows.length < 2) {
    throw new CatalogError(
      "EMPTY_CSV",
      "O CSV precisa conter um cabeçalho e ao menos uma linha de dados.",
      400,
    );
  }

  return {
    delimiter,
    parsedRows: validateCatalogMatrix(rows[0].cells, rows.slice(1)),
  };
}

export async function importOffersFromCsv(
  db: Database | Transaction,
  params: {
    supplierOrganizationId: string;
    csv: string;
    dryRun?: boolean;
    actorUserId?: string | null;
  },
): Promise<CsvImportReport> {
  const dryRun = params.dryRun ?? false;

  const [supplier] = await db
    .select({ id: organizations.id, isSupplier: organizations.isSupplier })
    .from(organizations)
    .where(eq(organizations.id, params.supplierOrganizationId))
    .limit(1);

  if (!supplier || !supplier.isSupplier) {
    throw new CatalogError(
      "SUPPLIER_NOT_FOUND",
      "Organização fornecedora não encontrada.",
      404,
    );
  }

  const { delimiter, parsedRows } = validateCatalogCsv(params.csv);

  // Load categories by slug + segment slug to avoid ambiguity across segments.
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

  // Load existing products for matching by GTIN/EAN or normalized name + category.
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

  type IndexedProduct = {
    id: string;
    categoryId: string;
    brand: string | null;
    gtinEan: string | null;
    baseUnit: BaseUnit;
    attributes: ProductAttributes;
  };
  const productById = new Map<string, IndexedProduct>();
  const productByEan = new Map<string, IndexedProduct>();
  const productByCategoryAndName = new Map<string, IndexedProduct[]>();
  const normalizeName = (name: string) =>
    name
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .trim();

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

  const finalReports: CsvImportRowReport[] = [];
  let createdProducts = 0;
  let upsertedOffers = 0;
  let validRows = 0;
  let importedRows = 0;
  let errorRows = 0;

  for (const item of parsedRows) {
    const lookup = item.data ?? item.lookup;
    let matchedProduct: IndexedProduct | undefined;
    let productIdNotFound = false;
    if (lookup.productId) {
      matchedProduct = productById.get(lookup.productId);
      productIdNotFound = !matchedProduct;
    } else {
      matchedProduct = lookup.gtinEan
        ? productByEan.get(lookup.gtinEan)
        : undefined;
    }

    let categoryId: string | undefined;
    let ambiguousCategoryError: string | null = null;
    if (lookup.categorySlug) {
      const candidates = categoriesBySlug.get(lookup.categorySlug) ?? [];
      if (lookup.segmentSlug) {
        categoryId = candidates.find(
          (c) => c.segmentSlug === lookup.segmentSlug,
        )?.id;
      } else if (candidates.length === 1) {
        categoryId = candidates[0].id;
      } else if (candidates.length > 1) {
        const segList = candidates.map((c) => c.segmentSlug).join(", ");
        ambiguousCategoryError = `Categoria "${lookup.categorySlug}" existe em múltiplos segmentos (${segList}); informe a coluna segment_slug.`;
      }
    }

    if (
      !lookup.productId &&
      !matchedProduct &&
      categoryId &&
      lookup.productName
    ) {
      const candidates = (
        productByCategoryAndName.get(
          `${categoryId}::${normalizeName(lookup.productName)}`,
        ) ?? []
      ).filter(
        (candidate) =>
          (!lookup.gtinEan ||
            !candidate.gtinEan ||
            candidate.gtinEan === lookup.gtinEan) &&
          (!lookup.brand ||
            !candidate.brand ||
            normalizeName(candidate.brand) === normalizeName(lookup.brand)),
      );
      matchedProduct =
        (lookup.baseUnitProvided
          ? candidates.find(
              (candidate) => candidate.baseUnit === lookup.baseUnit,
            )
          : undefined) ?? candidates[0];
    }

    const report = {
      ...item.report,
      packLabel: formatPackLabel(
        lookup.packUnit,
        lookup.packQuantity,
        matchedProduct?.baseUnit ?? lookup.baseUnit,
      ),
    };
    const row = item.data;
    if (!row) {
      errorRows++;
      finalReports.push(report);
      continue;
    }

    const rowErrors: string[] = [];
    if (
      matchedProduct &&
      row.baseUnitProvided &&
      row.baseUnit !== matchedProduct.baseUnit
    ) {
      rowErrors.push(
        `base_unit "${row.baseUnit}" diverge da unidade base do produto existente ("${matchedProduct.baseUnit}").`,
      );
    }

    let resolvedNewProductAttributes: ProductAttributes = {};

    if (!matchedProduct) {
      if (productIdNotFound) {
        rowErrors.push(
          `product_id "${lookup.productId}" não corresponde a um produto canônico existente.`,
        );
      }
      if (ambiguousCategoryError) {
        rowErrors.push(ambiguousCategoryError);
      }
      if (!row.productName) {
        rowErrors.push(
          "Produto não encontrado pelo GTIN/EAN; informe product_name para cadastrar.",
        );
      }
      if (!row.categorySlug) {
        rowErrors.push(
          "category_slug é obrigatório para cadastrar um novo produto canônico.",
        );
      } else if (!categoryId && !ambiguousCategoryError) {
        rowErrors.push(
          `Categoria "${row.categorySlug}" não encontrada no catálogo.`,
        );
      } else if (categoryId) {
        const schema = categorySchemaById.get(categoryId) ?? {};
        const coerced = coerceAndValidateCsvAttributes(
          row.rawAttributes,
          schema,
        );
        resolvedNewProductAttributes = coerced.attributes;
        for (const issue of coerced.issues) {
          rowErrors.push(issue.message);
        }
      }
    } else if (row.isActive !== false) {
      const schema = categorySchemaById.get(matchedProduct.categoryId) ?? {};
      const issues = validateProductAttributesDetailed(
        matchedProduct.attributes,
        schema,
      );
      for (const issue of issues) {
        rowErrors.push(issue.message);
      }
    }

    if (rowErrors.length > 0) {
      errorRows++;
      finalReports.push({
        ...report,
        status: "error",
        action: "none",
        errors: rowErrors,
      });
      continue;
    }

    const action: CsvImportRowReport["action"] = matchedProduct
      ? "upsert_offer"
      : "create_product_and_offer";
    validRows++;

    if (dryRun) {
      if (!matchedProduct && categoryId) {
        indexProduct(categoryId, row.productName, {
          id: `dry-run-${row.rowNumber}`,
          categoryId,
          brand: row.brand,
          gtinEan: row.gtinEan,
          baseUnit: row.baseUnit,
          attributes: resolvedNewProductAttributes,
        });
      }
      finalReports.push({
        ...report,
        status: "valid",
        action,
      });
      continue;
    }

    try {
      const txResult = await db.transaction(async (tx) => {
        let productId = matchedProduct?.id;
        let createdProduct: IndexedProduct | null = null;

        if (!productId) {
          const [inserted] = await tx
            .insert(canonicalProducts)
            .values({
              categoryId: categoryId!,
              name: row.productName,
              brand: row.brand,
              gtinEan: row.gtinEan,
              ncm: row.ncm,
              baseUnit: row.baseUnit,
              restricted: row.restricted,
              requiredBuyerDocTypes: [],
              attributes: resolvedNewProductAttributes,
              attributeSchemaIssues: [],
              attributeSchemaCheckedAt: new Date(),
            })
            .returning({ id: canonicalProducts.id });
          productId = inserted.id;
          createdProduct = {
            id: inserted.id,
            categoryId: categoryId!,
            brand: row.brand,
            gtinEan: row.gtinEan,
            baseUnit: row.baseUnit,
            attributes: resolvedNewProductAttributes,
          };
        }

        const nextAvailabilityStatus: OfferAvailabilityStatus | null =
          row.availabilityProvided
            ? (row.availabilityStatus ?? "UNKNOWN")
            : null;
        const nextAvailabilityQuantity =
          nextAvailabilityStatus !== null
            ? normalizeAvailabilityQuantity(
                nextAvailabilityStatus,
                row.availabilityQuantity,
              )
            : null;
        const nextAvailabilityUpdatedAt =
          nextAvailabilityStatus !== null &&
          nextAvailabilityStatus !== "UNKNOWN"
            ? new Date()
            : null;

        let previousAvailabilityStatus: OfferAvailabilityStatus | null = null;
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
                  params.supplierOrganizationId,
                ),
                eq(supplierOffers.productId, productId),
                eq(supplierOffers.packUnit, row.packUnit),
                sql`${supplierOffers.packQuantity} = ${String(row.packQuantity)}::numeric(12,3)`,
              ),
            )
            .limit(1);
          if (existingOffer) {
            previousAvailabilityStatus = existingOffer.availabilityStatus;
            previousAvailabilityQuantity = existingOffer.availabilityQuantity;
          }
        }

        const [upsertedOffer] = await tx
          .insert(supplierOffers)
          .values({
            supplierOrganizationId: params.supplierOrganizationId,
            productId,
            sku: row.sku,
            priceMode: row.priceMode,
            referencePriceCents: row.referencePriceCents,
            packUnit: row.packUnit,
            packQuantity: String(row.packQuantity),
            minOrderQuantity: row.minOrderQuantity,
            isActive: row.isActive ?? true,
            ...(nextAvailabilityStatus !== null
              ? {
                  availabilityStatus: nextAvailabilityStatus,
                  availabilityQuantity: nextAvailabilityQuantity,
                  availabilityUpdatedAt: nextAvailabilityUpdatedAt,
                  availabilitySource: "CSV_IMPORT" as const,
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
              sku: row.sku,
              priceMode: row.priceMode,
              referencePriceCents: row.referencePriceCents,
              minOrderQuantity: row.minOrderQuantity,
              ...(row.isActive !== null ? { isActive: row.isActive } : {}),
              ...(nextAvailabilityStatus !== null
                ? {
                    availabilityStatus: nextAvailabilityStatus,
                    availabilityQuantity: nextAvailabilityQuantity,
                    availabilityUpdatedAt: nextAvailabilityUpdatedAt,
                    availabilitySource: "CSV_IMPORT" as const,
                  }
                : {}),
              updatedAt: sql`now()`,
            },
          })
          .returning({
            id: supplierOffers.id,
            isActive: supplierOffers.isActive,
          });

        if (nextAvailabilityStatus !== null) {
          await tx.insert(supplierOfferAvailabilityHistory).values({
            offerId: upsertedOffer.id,
            supplierOrganizationId: params.supplierOrganizationId,
            actorUserId: params.actorUserId ?? null,
            previousStatus: previousAvailabilityStatus,
            status: nextAvailabilityStatus,
            previousQuantity: previousAvailabilityQuantity,
            quantity: nextAvailabilityQuantity,
            source: "CSV_IMPORT",
            note: null,
          });
        }

        if (row.priceMode === "ON_QUOTE" || row.tiersProvided) {
          await tx
            .delete(supplierOfferPriceTiers)
            .where(eq(supplierOfferPriceTiers.offerId, upsertedOffer.id));
        }
        if (row.priceMode === "PUBLIC_PRICE" && row.tiers.length > 0) {
          await tx.insert(supplierOfferPriceTiers).values(
            row.tiers.map((tier) => ({
              offerId: upsertedOffer.id,
              minQuantity: tier.minQuantity,
              maxQuantity: tier.maxQuantity,
              unitPriceCents: tier.unitPriceCents,
            })),
          );
        }

        if (upsertedOffer.isActive && row.priceMode === "PUBLIC_PRICE") {
          const snapshotTiers = row.tiersProvided
            ? row.tiers
            : await tx
                .select({
                  minQuantity: supplierOfferPriceTiers.minQuantity,
                  maxQuantity: supplierOfferPriceTiers.maxQuantity,
                  unitPriceCents: supplierOfferPriceTiers.unitPriceCents,
                })
                .from(supplierOfferPriceTiers)
                .where(eq(supplierOfferPriceTiers.offerId, upsertedOffer.id));
          await recordPublicOfferPriceSnapshots(tx, {
            offerId: upsertedOffer.id,
            productId,
            supplierOrganizationId: params.supplierOrganizationId,
            baseUnit: matchedProduct?.baseUnit ?? row.baseUnit,
            packUnit: row.packUnit,
            packQuantity: row.packQuantity,
            minOrderQuantity: row.minOrderQuantity,
            referencePriceCents: row.referencePriceCents,
            tiers: snapshotTiers,
          });
        }

        return { createdProduct };
      });

      if (txResult.createdProduct) {
        createdProducts++;
        indexProduct(categoryId!, row.productName, txResult.createdProduct);
      }
      upsertedOffers++;
      importedRows++;
      finalReports.push({
        ...report,
        status: "imported",
        action,
      });
    } catch {
      errorRows++;
      validRows--;
      finalReports.push({
        ...report,
        status: "error",
        action: "none",
        errors: [
          "Não foi possível gravar esta linha no banco de dados. Verifique os dados informados.",
        ],
      });
    }
  }

  return {
    dryRun,
    delimiter,
    totalRows: parsedRows.length,
    validRows,
    importedRows,
    errorRows,
    createdProducts,
    upsertedOffers,
    rows: finalReports,
  };
}
