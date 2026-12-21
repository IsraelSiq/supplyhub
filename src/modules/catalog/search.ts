import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db";
import { organizations, supplierCoverageAreas } from "@/db/schema/auth-orgs";
import {
  canonicalProducts,
  categories,
  productAliases,
  segments,
  supplierOfferPriceTiers,
  supplierOffers,
  type AttributeSchema,
  type AttributeSchemaIssue,
} from "@/db/schema/catalog";
import {
  resolveRestriction,
  type DocumentType,
  type RestrictionInfo,
} from "@/modules/compliance/restriction";
import {
  resolveOfferAvailability,
  type OfferAvailabilityView,
} from "./availability";
import {
  collectDescendantCategoryIds,
  listCategories,
  listSegments,
} from "./categories";
import {
  buildCoverageAreaMatchSql,
  isSupplierEligibleForLocation,
  resolveBuyerLocation,
  type CoverageAreaRecord,
  type ResolvedBuyerLocation,
} from "./coverage";
import { computeOfferPricing } from "./offers";
import type { NormalizedPriceTier, PriceTier } from "./price-tiers";
import type { BaseUnit } from "./units";

export type CatalogSearchParams = {
  productId?: string;
  q?: string;
  segmentSlug?: string;
  categoryId?: string;
  categorySlug?: string;
  ean?: string;
  state?: string;
  city?: string;
  cep?: string;
  restricted?: "all" | "restricted" | "unrestricted";
  attributes?: Record<string, string>;
  minPriceCents?: number;
  maxPriceCents?: number;
  includeOnQuote?: boolean;
  onlyEligible?: boolean;
  limit?: number;
  offset?: number;
};

export type PriceFilterOptions = {
  minPriceCents?: number;
  maxPriceCents?: number;
  includeOnQuote?: boolean;
};

export function normalizePriceBoundCents(
  value: number | undefined,
): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

export function parsePriceReaisToCents(raw: string): number | undefined {
  const cleaned = raw
    .trim()
    .replace(/^R\$\s*/i, "")
    .replace(/\s+/g, "");
  if (!cleaned) return undefined;
  let normalized: string;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    if (!/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(cleaned)) {
      return undefined;
    }
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, "");
  } else {
    normalized = cleaned.replace(",", ".");
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return undefined;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value * 100);
}

export function offerMatchesPriceFilter(
  offer: {
    priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
    referencePriceCents: number | null;
    minOrderQuantity?: number;
    tiers: readonly {
      unitPriceCents: number;
      maxQuantity?: number | null;
    }[];
  },
  filter: PriceFilterOptions,
): boolean {
  const minPriceCents = normalizePriceBoundCents(filter.minPriceCents);
  const maxPriceCents = normalizePriceBoundCents(filter.maxPriceCents);
  if (minPriceCents === undefined && maxPriceCents === undefined) {
    return true;
  }
  if (offer.priceMode === "ON_QUOTE") {
    return Boolean(filter.includeOnQuote);
  }
  const minOrderQuantity = offer.minOrderQuantity ?? 1;
  const prices: number[] = [];
  if (offer.referencePriceCents !== null) {
    prices.push(offer.referencePriceCents);
  }
  for (const tier of offer.tiers) {
    if (
      tier.maxQuantity !== undefined &&
      tier.maxQuantity !== null &&
      tier.maxQuantity < minOrderQuantity
    ) {
      continue;
    }
    prices.push(tier.unitPriceCents);
  }
  return prices.some(
    (price) =>
      (minPriceCents === undefined || price >= minPriceCents) &&
      (maxPriceCents === undefined || price <= maxPriceCents),
  );
}

function buildPriceRangeSql(
  column: SQL,
  minPriceCents: number | undefined,
  maxPriceCents: number | undefined,
): SQL {
  const parts: SQL[] = [];
  if (minPriceCents !== undefined) {
    parts.push(sql`${column} >= ${minPriceCents}`);
  }
  if (maxPriceCents !== undefined) {
    parts.push(sql`${column} <= ${maxPriceCents}`);
  }
  return parts.length === 2 ? sql`(${parts[0]} AND ${parts[1]})` : parts[0];
}

function buildPriceFilterMatchSql(
  minPriceCents: number | undefined,
  maxPriceCents: number | undefined,
  includeOnQuote: boolean,
): SQL | null {
  if (minPriceCents === undefined && maxPriceCents === undefined) {
    return null;
  }
  const refRange = buildPriceRangeSql(
    sql`so.reference_price_cents`,
    minPriceCents,
    maxPriceCents,
  );
  const tierRange = buildPriceRangeSql(
    sql`sopt.unit_price_cents`,
    minPriceCents,
    maxPriceCents,
  );
  const publicPriceMatch = sql`
    (
      so.price_mode = 'PUBLIC_PRICE'
      AND (
        (so.reference_price_cents IS NOT NULL AND ${refRange})
        OR EXISTS (
          SELECT 1
          FROM supplier_offer_price_tiers sopt
          WHERE sopt.offer_id = so.id
            AND (sopt.max_quantity IS NULL OR sopt.max_quantity >= so.min_order_quantity)
            AND ${tierRange}
        )
      )
    )
  `;
  if (includeOnQuote) {
    return sql`(so.price_mode = 'ON_QUOTE' OR ${publicPriceMatch})`;
  }
  return publicPriceMatch;
}

export type SearchOfferSummary = {
  offerId: string;
  supplierOrganizationId: string;
  supplierName: string;
  supplierState: string | null;
  supplierCity: string | null;
  sku: string | null;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents: number | null;
  packUnit: string;
  packQuantity: number;
  packLabel: string;
  normalizedUnitPriceCents: number | null;
  minOrderQuantity: number;
  availability: OfferAvailabilityView;
  tiers: NormalizedPriceTier[];
};

export type CatalogSearchItem = {
  id: string;
  name: string;
  brand: string | null;
  description: string | null;
  gtinEan: string | null;
  ncm: string | null;
  baseUnit: BaseUnit;
  attributes: Record<string, string | number | boolean>;
  attributeSchemaIssues: AttributeSchemaIssue[];
  hasIncompatibleAttributes: boolean;
  aliases: string[];
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  segmentId: string;
  segmentSlug: string;
  segmentName: string;
  restriction: RestrictionInfo;
  eligibleOffers: SearchOfferSummary[];
  eligibleSupplierCount: number;
  relevanceScore: number;
};

export type CatalogSearchResult = {
  items: CatalogSearchItem[];
  total: number;
  limit: number;
  offset: number;
  appliedLocation: ResolvedBuyerLocation;
  facets: {
    segments: Array<{
      id: string;
      slug: string;
      name: string;
      isRegulated: boolean;
    }>;
    categories: Array<{
      id: string;
      parentId: string | null;
      segmentId: string;
      segmentSlug: string;
      slug: string;
      name: string;
      restrictionLevel: "NONE" | "RESTRICTED";
      attributeSchema: AttributeSchema;
    }>;
    activeCategorySchema: AttributeSchema;
  };
};

export function productTextSearch(q: string) {
  const qDigits = q.replace(/\D/g, "");
  // Keep productTsvExpr identical to canonical_products_search_tsv_idx (migration 0002)
  // so PostgreSQL can use the GIN index, matching category name in parallel via OR.
  const productTsvExpr = sql`to_tsvector('portuguese', immutable_unaccent(coalesce(${canonicalProducts.name}, '') || ' ' || coalesce(${canonicalProducts.brand}, '') || ' ' || coalesce(${canonicalProducts.description}, '')))`;
  const categoryTsvExpr = sql`to_tsvector('portuguese', immutable_unaccent(coalesce(${categories.name}, '')))`;
  const tsqExpr = sql`plainto_tsquery('portuguese', immutable_unaccent(${q}))`;
  const nameNorm = sql`immutable_unaccent(lower(${canonicalProducts.name}))`;
  const brandNorm = sql`immutable_unaccent(lower(coalesce(${canonicalProducts.brand}, '')))`;
  const qNorm = sql`immutable_unaccent(lower(${q}))`;
  const escapedQuery = q.replace(/[\\%_]/g, (char) => `\\${char}`);
  const qLike = sql`immutable_unaccent(lower(${escapedQuery}))`;

  const aliasMatchSql = sql`
    EXISTS (
      SELECT 1
      FROM product_aliases pa
      WHERE pa.product_id = ${canonicalProducts.id}
        AND (
          immutable_unaccent(lower(pa.alias)) LIKE '%' || ${qLike} || '%'
          OR word_similarity(${qNorm}, immutable_unaccent(lower(pa.alias))) >= 0.4
        )
    )
  `;

  const exactEanMatchSql =
    qDigits.length >= 6 ? eq(canonicalProducts.gtinEan, qDigits) : sql`false`;
  const eanPrefixMatchSql =
    qDigits.length >= 6
      ? sql`${canonicalProducts.gtinEan} LIKE ${`${qDigits}%`}`
      : sql`false`;

  const match = sql`
    (
      ${productTsvExpr} @@ ${tsqExpr}
      OR (${productTsvExpr} || ${categoryTsvExpr}) @@ ${tsqExpr}
      OR ${nameNorm} LIKE '%' || ${qLike} || '%'
      OR ${brandNorm} LIKE '%' || ${qLike} || '%'
      OR word_similarity(${qNorm}, ${nameNorm}) >= 0.35
      OR similarity(${qNorm}, ${nameNorm}) >= 0.25
      OR word_similarity(${qNorm}, ${brandNorm}) >= 0.5
      OR ${aliasMatchSql}
      OR ${eanPrefixMatchSql}
    )
  `;

  const relevance = sql<number>`(
    CASE WHEN ${exactEanMatchSql} THEN 20 WHEN ${eanPrefixMatchSql} THEN 10 ELSE 0 END
    + (ts_rank(${productTsvExpr} || ${categoryTsvExpr}, ${tsqExpr}) * 3)
    + (GREATEST(word_similarity(${qNorm}, ${nameNorm}), similarity(${qNorm}, ${nameNorm})) * 2)
    + CASE WHEN ${aliasMatchSql} THEN 1.5 ELSE 0 END
  )::double precision`;
  return { match, relevance, productTsvExpr, categoryTsvExpr, tsqExpr };
}

export async function searchCatalog(
  db: Database,
  params: CatalogSearchParams = {},
): Promise<CatalogSearchResult> {
  const limit = Math.min(Math.max(params.limit ?? 24, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const q = params.q?.trim() || "";
  const ean = params.ean?.replace(/\D/g, "") || "";
  const location = resolveBuyerLocation({
    state: params.state,
    city: params.city,
    cep: params.cep,
  });
  const hasLocation = Boolean(location.state || location.cep || location.city);
  const filterByCoverage = params.onlyEligible ?? hasLocation;
  const minPriceCents = normalizePriceBoundCents(params.minPriceCents);
  const maxPriceCents = normalizePriceBoundCents(params.maxPriceCents);
  const hasPriceFilter =
    minPriceCents !== undefined || maxPriceCents !== undefined;
  const includeOnQuote = hasPriceFilter ? Boolean(params.includeOnQuote) : true;

  const [allSegments, allCategories] = await Promise.all([
    listSegments(db),
    listCategories(db),
  ]);

  let resolvedCategoryId = params.categoryId;
  if (!resolvedCategoryId && params.categorySlug) {
    const found = allCategories.find(
      (c) =>
        c.slug === params.categorySlug &&
        (!params.segmentSlug || c.segmentSlug === params.segmentSlug),
    );
    resolvedCategoryId = found?.id;
  }

  const activeCategory = resolvedCategoryId
    ? allCategories.find((c) => c.id === resolvedCategoryId)
    : undefined;

  const conditions: SQL[] = [];

  if (params.productId) {
    conditions.push(eq(canonicalProducts.id, params.productId));
  }

  if (params.segmentSlug) {
    conditions.push(eq(segments.slug, params.segmentSlug));
  }

  if (resolvedCategoryId) {
    const allowedIds = collectDescendantCategoryIds(
      allCategories,
      resolvedCategoryId,
    );
    conditions.push(inArray(canonicalProducts.categoryId, allowedIds));
  } else if (params.categorySlug) {
    // Unknown category slug should return empty set.
    conditions.push(sql`false`);
  }

  if (ean) {
    conditions.push(eq(canonicalProducts.gtinEan, ean));
  }

  if (params.restricted === "restricted") {
    conditions.push(
      sql`(${canonicalProducts.restricted} = true OR ${categories.restrictionLevel} = 'RESTRICTED')`,
    );
  } else if (params.restricted === "unrestricted") {
    conditions.push(
      sql`(${canonicalProducts.restricted} = false AND ${categories.restrictionLevel} = 'NONE')`,
    );
  }

  if (params.attributes) {
    for (const [key, rawValue] of Object.entries(params.attributes)) {
      const value = rawValue.trim();
      if (!value) continue;
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) continue;

      const fieldDef = activeCategory?.attributeSchema[key];
      if (fieldDef?.type === "text") {
        conditions.push(
          sql`immutable_unaccent(lower(coalesce(${canonicalProducts.attributes} ->> ${key}, ''))) LIKE '%' || immutable_unaccent(lower(${value})) || '%'`,
        );
      } else {
        conditions.push(
          sql`immutable_unaccent(lower(coalesce(${canonicalProducts.attributes} ->> ${key}, ''))) = immutable_unaccent(lower(${value}))`,
        );
      }
    }
  }

  const coverageMatch =
    filterByCoverage && hasLocation
      ? buildCoverageAreaMatchSql(location)
      : null;
  const priceMatch = buildPriceFilterMatchSql(
    minPriceCents,
    maxPriceCents,
    includeOnQuote,
  );

  if (coverageMatch && priceMatch) {
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM supplier_offers so
        INNER JOIN organizations o ON o.id = so.supplier_organization_id
        INNER JOIN supplier_coverage_areas sca ON sca.organization_id = o.id
        WHERE so.product_id = ${canonicalProducts.id}
          AND so.is_active = true
          AND o.is_supplier = true
          AND o.status = 'ACTIVE'
          AND ${coverageMatch}
          AND ${priceMatch}
      )
    `);
  } else if (coverageMatch) {
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM supplier_offers so
        INNER JOIN organizations o ON o.id = so.supplier_organization_id
        INNER JOIN supplier_coverage_areas sca ON sca.organization_id = o.id
        WHERE so.product_id = ${canonicalProducts.id}
          AND so.is_active = true
          AND o.is_supplier = true
          AND o.status = 'ACTIVE'
          AND ${coverageMatch}
      )
    `);
  } else if (priceMatch) {
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM supplier_offers so
        INNER JOIN organizations o ON o.id = so.supplier_organization_id
        WHERE so.product_id = ${canonicalProducts.id}
          AND so.is_active = true
          AND o.is_supplier = true
          AND o.status = 'ACTIVE'
          AND ${priceMatch}
      )
    `);
  }

  const textSearch = q ? productTextSearch(q) : undefined;
  if (textSearch) conditions.push(textSearch.match);
  const relevanceExpr = textSearch?.relevance ?? sql<number>`0`;

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(canonicalProducts)
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(whereClause);

  const productRows = await db
    .select({
      id: canonicalProducts.id,
      name: canonicalProducts.name,
      brand: canonicalProducts.brand,
      description: canonicalProducts.description,
      gtinEan: canonicalProducts.gtinEan,
      ncm: canonicalProducts.ncm,
      baseUnit: canonicalProducts.baseUnit,
      attributes: canonicalProducts.attributes,
      attributeSchemaIssues: canonicalProducts.attributeSchemaIssues,
      restricted: canonicalProducts.restricted,
      requiredBuyerDocTypes: canonicalProducts.requiredBuyerDocTypes,
      categoryId: categories.id,
      categorySlug: categories.slug,
      categoryName: categories.name,
      categoryRestrictionLevel: categories.restrictionLevel,
      categoryRequiredDocs: categories.requiredBuyerDocTypes,
      segmentId: segments.id,
      segmentSlug: segments.slug,
      segmentName: segments.name,
      relevanceScore: relevanceExpr,
    })
    .from(canonicalProducts)
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(whereClause)
    .orderBy(
      q ? sql`${relevanceExpr} DESC` : asc(canonicalProducts.name),
      asc(canonicalProducts.name),
      asc(canonicalProducts.id),
    )
    .limit(limit)
    .offset(offset);

  const productIds = productRows.map((p) => p.id);

  // Hydrate aliases, active offers, supplier coverage areas, and price tiers in parallel.
  const [aliasRows, offerRows] =
    productIds.length > 0
      ? await Promise.all([
          db
            .select({
              productId: productAliases.productId,
              alias: productAliases.alias,
            })
            .from(productAliases)
            .where(inArray(productAliases.productId, productIds)),
          db
            .select({
              offerId: supplierOffers.id,
              productId: supplierOffers.productId,
              supplierOrganizationId: supplierOffers.supplierOrganizationId,
              supplierTradeName: organizations.tradeName,
              supplierLegalName: organizations.legalName,
              supplierState: organizations.state,
              supplierCity: organizations.city,
              sku: supplierOffers.sku,
              priceMode: supplierOffers.priceMode,
              referencePriceCents: supplierOffers.referencePriceCents,
              packUnit: supplierOffers.packUnit,
              packQuantity: supplierOffers.packQuantity,
              minOrderQuantity: supplierOffers.minOrderQuantity,
              availabilityStatus: supplierOffers.availabilityStatus,
              availabilityQuantity: supplierOffers.availabilityQuantity,
              availabilityUpdatedAt: supplierOffers.availabilityUpdatedAt,
              availabilitySource: supplierOffers.availabilitySource,
            })
            .from(supplierOffers)
            .innerJoin(
              organizations,
              eq(supplierOffers.supplierOrganizationId, organizations.id),
            )
            .where(
              and(
                inArray(supplierOffers.productId, productIds),
                eq(supplierOffers.isActive, true),
                eq(organizations.isSupplier, true),
                eq(organizations.status, "ACTIVE"),
              ),
            ),
        ])
      : [[], []];

  const supplierIds = Array.from(
    new Set(offerRows.map((o) => o.supplierOrganizationId)),
  );
  const offerIds = offerRows.map((o) => o.offerId);

  const [coverageRows, tierRows] = await Promise.all([
    supplierIds.length > 0
      ? db
          .select({
            organizationId: supplierCoverageAreas.organizationId,
            type: supplierCoverageAreas.type,
            state: supplierCoverageAreas.state,
            city: supplierCoverageAreas.city,
            cepStart: supplierCoverageAreas.cepStart,
            cepEnd: supplierCoverageAreas.cepEnd,
          })
          .from(supplierCoverageAreas)
          .where(inArray(supplierCoverageAreas.organizationId, supplierIds))
      : [],
    offerIds.length > 0
      ? db
          .select({
            offerId: supplierOfferPriceTiers.offerId,
            minQuantity: supplierOfferPriceTiers.minQuantity,
            maxQuantity: supplierOfferPriceTiers.maxQuantity,
            unitPriceCents: supplierOfferPriceTiers.unitPriceCents,
          })
          .from(supplierOfferPriceTiers)
          .where(inArray(supplierOfferPriceTiers.offerId, offerIds))
          .orderBy(asc(supplierOfferPriceTiers.minQuantity))
      : [],
  ]);

  const aliasesByProduct = new Map<string, string[]>();
  for (const row of aliasRows) {
    const list = aliasesByProduct.get(row.productId) ?? [];
    list.push(row.alias);
    aliasesByProduct.set(row.productId, list);
  }

  const coverageBySupplier = new Map<string, CoverageAreaRecord[]>();
  for (const row of coverageRows) {
    const list = coverageBySupplier.get(row.organizationId) ?? [];
    list.push({
      type: row.type,
      state: row.state,
      city: row.city,
      cepStart: row.cepStart,
      cepEnd: row.cepEnd,
    });
    coverageBySupplier.set(row.organizationId, list);
  }

  const tiersByOffer = new Map<string, PriceTier[]>();
  for (const row of tierRows) {
    const list = tiersByOffer.get(row.offerId) ?? [];
    list.push({
      minQuantity: row.minQuantity,
      maxQuantity: row.maxQuantity,
      unitPriceCents: row.unitPriceCents,
    });
    tiersByOffer.set(row.offerId, list);
  }

  const baseUnitByProduct = new Map(
    productRows.map((p) => [p.id, p.baseUnit as BaseUnit]),
  );

  const offersByProduct = new Map<string, SearchOfferSummary[]>();
  for (const offer of offerRows) {
    const supplierCoverage =
      coverageBySupplier.get(offer.supplierOrganizationId) ?? [];
    if (
      hasLocation &&
      !isSupplierEligibleForLocation(supplierCoverage, location)
    ) {
      continue;
    }

    const offerTiers = tiersByOffer.get(offer.offerId) ?? [];
    if (
      hasPriceFilter &&
      !offerMatchesPriceFilter(
        {
          priceMode: offer.priceMode,
          referencePriceCents: offer.referencePriceCents,
          minOrderQuantity: offer.minOrderQuantity,
          tiers: offerTiers,
        },
        { minPriceCents, maxPriceCents, includeOnQuote },
      )
    ) {
      continue;
    }

    const packQuantity = Number(offer.packQuantity);
    const baseUnit = baseUnitByProduct.get(offer.productId) ?? "UN";
    const pricing = computeOfferPricing({
      priceMode: offer.priceMode,
      referencePriceCents: offer.referencePriceCents,
      packUnit: offer.packUnit,
      packQuantity,
      baseUnit,
      tiers: offerTiers,
    });

    const list = offersByProduct.get(offer.productId) ?? [];
    list.push({
      offerId: offer.offerId,
      supplierOrganizationId: offer.supplierOrganizationId,
      supplierName: offer.supplierTradeName || offer.supplierLegalName,
      supplierState: offer.supplierState ? offer.supplierState.trim() : null,
      supplierCity: offer.supplierCity,
      sku: offer.sku,
      priceMode: offer.priceMode,
      referencePriceCents: offer.referencePriceCents,
      packUnit: offer.packUnit,
      packQuantity,
      packLabel: pricing.packLabel,
      normalizedUnitPriceCents: pricing.normalizedUnitPriceCents,
      minOrderQuantity: offer.minOrderQuantity,
      availability: resolveOfferAvailability({
        status: offer.availabilityStatus,
        quantity: offer.availabilityQuantity,
        updatedAt: offer.availabilityUpdatedAt,
        source: offer.availabilitySource,
      }),
      tiers: pricing.tiers,
    });
    offersByProduct.set(offer.productId, list);
  }

  const items: CatalogSearchItem[] = productRows.map((row) => {
    const eligibleOffers = (offersByProduct.get(row.id) ?? []).sort((a, b) => {
      if (
        a.normalizedUnitPriceCents !== null &&
        b.normalizedUnitPriceCents !== null
      ) {
        return a.normalizedUnitPriceCents - b.normalizedUnitPriceCents;
      }
      if (a.normalizedUnitPriceCents !== null) return -1;
      if (b.normalizedUnitPriceCents !== null) return 1;
      return a.supplierName.localeCompare(b.supplierName, "pt-BR");
    });

    const uniqueSuppliers = new Set(
      eligibleOffers.map((o) => o.supplierOrganizationId),
    );

    const restriction = resolveRestriction(
      {
        restrictionLevel: row.categoryRestrictionLevel,
        requiredBuyerDocTypes: row.categoryRequiredDocs as DocumentType[],
      },
      {
        restricted: row.restricted,
        requiredBuyerDocTypes: row.requiredBuyerDocTypes as DocumentType[],
      },
    );

    return {
      id: row.id,
      name: row.name,
      brand: row.brand,
      description: row.description,
      gtinEan: row.gtinEan,
      ncm: row.ncm ? row.ncm.trim() : null,
      baseUnit: row.baseUnit as BaseUnit,
      attributes: row.attributes,
      attributeSchemaIssues: row.attributeSchemaIssues,
      hasIncompatibleAttributes: row.attributeSchemaIssues.length > 0,
      aliases: aliasesByProduct.get(row.id) ?? [],
      categoryId: row.categoryId,
      categorySlug: row.categorySlug,
      categoryName: row.categoryName,
      segmentId: row.segmentId,
      segmentSlug: row.segmentSlug,
      segmentName: row.segmentName,
      restriction,
      eligibleOffers,
      eligibleSupplierCount: uniqueSuppliers.size,
      relevanceScore: Number(row.relevanceScore ?? 0),
    };
  });

  const facetCategories = allCategories
    .filter((c) => !params.segmentSlug || c.segmentSlug === params.segmentSlug)
    .map((c) => ({
      id: c.id,
      parentId: c.parentId,
      segmentId: c.segmentId,
      segmentSlug: c.segmentSlug ?? "",
      slug: c.slug,
      name: c.name,
      restrictionLevel: c.restrictionLevel,
      attributeSchema: c.attributeSchema,
    }));

  return {
    items,
    total,
    limit,
    offset,
    appliedLocation: location,
    facets: {
      segments: allSegments.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        isRegulated: s.isRegulated,
      })),
      categories: facetCategories,
      activeCategorySchema: activeCategory?.attributeSchema ?? {},
    },
  };
}
