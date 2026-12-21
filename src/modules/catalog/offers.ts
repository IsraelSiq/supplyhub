import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db";
import type { Transaction } from "@/modules/auth-orgs/session";
import { organizations } from "@/db/schema/auth-orgs";
import {
  canonicalProducts,
  categories,
  segments,
  supplierOfferPriceTiers,
  supplierOffers,
} from "@/db/schema/catalog";
import {
  normalizePriceTiers,
  validatePriceTiers,
  type NormalizedPriceTier,
  type PriceTier,
} from "./price-tiers";
import {
  formatPackLabel,
  normalizeUnitPriceCents,
  type BaseUnit,
} from "./units";
import { CatalogError } from "./errors";
import {
  createOfferSchema,
  type CreateOfferInput,
  type UpdateOfferInput,
} from "./schemas";

export type SupplierOfferRecord = {
  id: string;
  supplierOrganizationId: string;
  supplierName: string;
  productId: string;
  productName: string;
  productBrand: string | null;
  productBaseUnit: BaseUnit;
  productGtinEan: string | null;
  productNcm: string | null;
  productRestricted: boolean;
  segmentSlug: string;
  categorySlug: string;
  categoryName: string;
  sku: string | null;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents: number | null;
  packUnit: string;
  packQuantity: number;
  packLabel: string;
  normalizedUnitPriceCents: number | null;
  minOrderQuantity: number;
  isActive: boolean;
  tiers: NormalizedPriceTier[];
  createdAt: Date;
  updatedAt: Date;
};

export function computeOfferPricing(params: {
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents: number | null;
  packUnit: string;
  packQuantity: number;
  baseUnit: BaseUnit;
  tiers: readonly PriceTier[];
}): {
  packLabel: string;
  normalizedUnitPriceCents: number | null;
  tiers: NormalizedPriceTier[];
} {
  const packLabel = formatPackLabel(
    params.packUnit,
    params.packQuantity,
    params.baseUnit,
  );

  if (params.priceMode === "ON_QUOTE") {
    return {
      packLabel,
      normalizedUnitPriceCents: null,
      tiers: [],
    };
  }

  const normalizedTiers =
    params.packQuantity > 0
      ? normalizePriceTiers(params.tiers, params.packQuantity)
      : [];

  const effectivePackPrice =
    params.referencePriceCents ?? normalizedTiers[0]?.unitPriceCents ?? null;

  return {
    packLabel,
    normalizedUnitPriceCents:
      effectivePackPrice !== null && params.packQuantity > 0
        ? normalizeUnitPriceCents(effectivePackPrice, params.packQuantity)
        : null,
    tiers: normalizedTiers,
  };
}

export async function listSuppliers(db: Database) {
  return db
    .select({
      id: organizations.id,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
      cnpj: organizations.cnpj,
      state: organizations.state,
      city: organizations.city,
    })
    .from(organizations)
    .where(eq(organizations.isSupplier, true))
    .orderBy(asc(organizations.legalName));
}

const offerSelect = {
  id: supplierOffers.id,
  supplierOrganizationId: supplierOffers.supplierOrganizationId,
  supplierTradeName: organizations.tradeName,
  supplierLegalName: organizations.legalName,
  productId: supplierOffers.productId,
  productName: canonicalProducts.name,
  productBrand: canonicalProducts.brand,
  productBaseUnit: canonicalProducts.baseUnit,
  productGtinEan: canonicalProducts.gtinEan,
  productNcm: canonicalProducts.ncm,
  productRestricted: canonicalProducts.restricted,
  segmentSlug: segments.slug,
  categorySlug: categories.slug,
  categoryName: categories.name,
  sku: supplierOffers.sku,
  priceMode: supplierOffers.priceMode,
  referencePriceCents: supplierOffers.referencePriceCents,
  packUnit: supplierOffers.packUnit,
  packQuantity: supplierOffers.packQuantity,
  minOrderQuantity: supplierOffers.minOrderQuantity,
  isActive: supplierOffers.isActive,
  createdAt: supplierOffers.createdAt,
  updatedAt: supplierOffers.updatedAt,
};

async function hydrateOffers(
  db: Database | Transaction,
  rows: Array<{
    id: string;
    supplierOrganizationId: string;
    supplierTradeName: string | null;
    supplierLegalName: string;
    productId: string;
    productName: string;
    productBrand: string | null;
    productBaseUnit: BaseUnit;
    productGtinEan: string | null;
    productNcm: string | null;
    productRestricted: boolean;
    segmentSlug: string;
    categorySlug: string;
    categoryName: string;
    sku: string | null;
    priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
    referencePriceCents: number | null;
    packUnit: string;
    packQuantity: string;
    minOrderQuantity: number;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }>,
): Promise<SupplierOfferRecord[]> {
  if (rows.length === 0) return [];
  const offerIds = rows.map((r) => r.id);
  const tierRows = await db
    .select({
      offerId: supplierOfferPriceTiers.offerId,
      minQuantity: supplierOfferPriceTiers.minQuantity,
      maxQuantity: supplierOfferPriceTiers.maxQuantity,
      unitPriceCents: supplierOfferPriceTiers.unitPriceCents,
    })
    .from(supplierOfferPriceTiers)
    .where(inArray(supplierOfferPriceTiers.offerId, offerIds))
    .orderBy(asc(supplierOfferPriceTiers.minQuantity));

  const tiersByOffer = new Map<string, PriceTier[]>();
  for (const tier of tierRows) {
    const list = tiersByOffer.get(tier.offerId) ?? [];
    list.push({
      minQuantity: tier.minQuantity,
      maxQuantity: tier.maxQuantity,
      unitPriceCents: tier.unitPriceCents,
    });
    tiersByOffer.set(tier.offerId, list);
  }

  return rows.map((row) => {
    const packQuantity = Number(row.packQuantity);
    const pricing = computeOfferPricing({
      priceMode: row.priceMode,
      referencePriceCents: row.referencePriceCents,
      packUnit: row.packUnit,
      packQuantity,
      baseUnit: row.productBaseUnit,
      tiers: tiersByOffer.get(row.id) ?? [],
    });

    return {
      id: row.id,
      supplierOrganizationId: row.supplierOrganizationId,
      supplierName: row.supplierTradeName || row.supplierLegalName,
      productId: row.productId,
      productName: row.productName,
      productBrand: row.productBrand,
      productBaseUnit: row.productBaseUnit,
      productGtinEan: row.productGtinEan,
      productNcm: row.productNcm,
      productRestricted: row.productRestricted,
      segmentSlug: row.segmentSlug,
      categorySlug: row.categorySlug,
      categoryName: row.categoryName,
      sku: row.sku,
      priceMode: row.priceMode,
      referencePriceCents: row.referencePriceCents,
      packUnit: row.packUnit,
      packQuantity,
      packLabel: pricing.packLabel,
      normalizedUnitPriceCents: pricing.normalizedUnitPriceCents,
      minOrderQuantity: row.minOrderQuantity,
      isActive: row.isActive,
      tiers: pricing.tiers,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export async function listOffers(
  db: Database | Transaction,
  filters?: {
    supplierOrganizationId?: string;
    productId?: string;
    priceMode?: "PUBLIC_PRICE" | "ON_QUOTE";
    activeOnly?: boolean;
  },
): Promise<SupplierOfferRecord[]> {
  const conditions = [];
  if (filters?.supplierOrganizationId) {
    conditions.push(
      eq(supplierOffers.supplierOrganizationId, filters.supplierOrganizationId),
    );
  }
  if (filters?.productId) {
    conditions.push(eq(supplierOffers.productId, filters.productId));
  }
  if (filters?.priceMode) {
    conditions.push(eq(supplierOffers.priceMode, filters.priceMode));
  }
  if (filters?.activeOnly) {
    conditions.push(eq(supplierOffers.isActive, true));
  }

  const rows = await db
    .select(offerSelect)
    .from(supplierOffers)
    .innerJoin(
      organizations,
      eq(supplierOffers.supplierOrganizationId, organizations.id),
    )
    .innerJoin(
      canonicalProducts,
      eq(supplierOffers.productId, canonicalProducts.id),
    )
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(canonicalProducts.name), asc(supplierOffers.packUnit));

  return hydrateOffers(db, rows);
}

export async function getOfferById(
  db: Database | Transaction,
  id: string,
  activeOnly = false,
): Promise<SupplierOfferRecord> {
  const rows = await db
    .select(offerSelect)
    .from(supplierOffers)
    .innerJoin(
      organizations,
      eq(supplierOffers.supplierOrganizationId, organizations.id),
    )
    .innerJoin(
      canonicalProducts,
      eq(supplierOffers.productId, canonicalProducts.id),
    )
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(
      and(
        eq(supplierOffers.id, id),
        activeOnly ? eq(supplierOffers.isActive, true) : undefined,
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    throw new CatalogError("OFFER_NOT_FOUND", "Oferta não encontrada.", 404);
  }
  const [offer] = await hydrateOffers(db, rows);
  return offer;
}

export async function createOffer(
  db: Database | Transaction,
  rawInput: CreateOfferInput,
): Promise<SupplierOfferRecord> {
  const input = createOfferSchema.parse(rawInput);

  const tierErrors = validatePriceTiers(input.tiers);
  if (tierErrors.length > 0) {
    throw new CatalogError(
      "INVALID_PRICE_TIERS",
      tierErrors.join(" "),
      400,
      tierErrors,
    );
  }

  const [supplier] = await db
    .select({ id: organizations.id, isSupplier: organizations.isSupplier })
    .from(organizations)
    .where(eq(organizations.id, input.supplierOrganizationId))
    .limit(1);
  if (!supplier || !supplier.isSupplier) {
    throw new CatalogError(
      "SUPPLIER_NOT_FOUND",
      "Organização fornecedora não encontrada.",
      404,
    );
  }

  const [product] = await db
    .select({ id: canonicalProducts.id })
    .from(canonicalProducts)
    .where(eq(canonicalProducts.id, input.productId))
    .limit(1);
  if (!product) {
    throw new CatalogError("PRODUCT_NOT_FOUND", "Produto não encontrado.", 404);
  }

  const offerId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(supplierOffers)
      .values({
        supplierOrganizationId: input.supplierOrganizationId,
        productId: input.productId,
        sku: input.sku ?? null,
        priceMode: input.priceMode,
        referencePriceCents:
          input.priceMode === "ON_QUOTE"
            ? null
            : (input.referencePriceCents ?? null),
        packUnit: input.packUnit.toUpperCase(),
        packQuantity: String(input.packQuantity),
        minOrderQuantity: input.minOrderQuantity,
        isActive: input.isActive,
      })
      .returning({ id: supplierOffers.id });

    if (input.priceMode === "PUBLIC_PRICE" && input.tiers.length > 0) {
      await tx.insert(supplierOfferPriceTiers).values(
        input.tiers.map((tier) => ({
          offerId: created.id,
          minQuantity: tier.minQuantity,
          maxQuantity: tier.maxQuantity,
          unitPriceCents: tier.unitPriceCents,
        })),
      );
    }

    return created.id;
  });

  return getOfferById(db, offerId);
}

export async function updateOffer(
  db: Database | Transaction,
  id: string,
  input: UpdateOfferInput,
): Promise<SupplierOfferRecord> {
  const existing = await getOfferById(db, id);

  if (input.tiers !== undefined) {
    const tierErrors = validatePriceTiers(input.tiers);
    if (tierErrors.length > 0) {
      throw new CatalogError(
        "INVALID_PRICE_TIERS",
        tierErrors.join(" "),
        400,
        tierErrors,
      );
    }
  }

  const nextPriceMode = input.priceMode ?? existing.priceMode;
  const nextRefPrice =
    nextPriceMode === "ON_QUOTE"
      ? null
      : input.referencePriceCents !== undefined
        ? input.referencePriceCents
        : existing.referencePriceCents;
  const nextTiers = input.tiers ?? existing.tiers;

  if (
    nextPriceMode === "PUBLIC_PRICE" &&
    nextRefPrice === null &&
    nextTiers.length === 0
  ) {
    throw new CatalogError(
      "MISSING_PRICE",
      "Ofertas PUBLIC_PRICE exigem preço de referência ou ao menos uma faixa de preço.",
      400,
    );
  }

  await db.transaction(async (tx) => {
    await tx
      .update(supplierOffers)
      .set({
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        priceMode: nextPriceMode,
        referencePriceCents: nextRefPrice,
        ...(input.packUnit !== undefined
          ? { packUnit: input.packUnit.toUpperCase() }
          : {}),
        ...(input.packQuantity !== undefined
          ? { packQuantity: String(input.packQuantity) }
          : {}),
        ...(input.minOrderQuantity !== undefined
          ? { minOrderQuantity: input.minOrderQuantity }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      })
      .where(eq(supplierOffers.id, id));

    if (nextPriceMode === "ON_QUOTE") {
      await tx
        .delete(supplierOfferPriceTiers)
        .where(eq(supplierOfferPriceTiers.offerId, id));
    } else if (input.tiers !== undefined) {
      await tx
        .delete(supplierOfferPriceTiers)
        .where(eq(supplierOfferPriceTiers.offerId, id));
      if (input.tiers.length > 0) {
        await tx.insert(supplierOfferPriceTiers).values(
          input.tiers.map((tier) => ({
            offerId: id,
            minQuantity: tier.minQuantity,
            maxQuantity: tier.maxQuantity,
            unitPriceCents: tier.unitPriceCents,
          })),
        );
      }
    }
  });

  return getOfferById(db, id);
}

export async function deleteOffer(db: Transaction, id: string): Promise<void> {
  await getOfferById(db, id);
  await db.delete(supplierOffers).where(eq(supplierOffers.id, id));
}
