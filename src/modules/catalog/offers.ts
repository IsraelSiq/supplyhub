import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db";
import type { Transaction } from "@/modules/auth-orgs/session";
import { organizations } from "@/db/schema/auth-orgs";
import {
  canonicalProducts,
  categories,
  segments,
  supplierOfferAvailabilityHistory,
  supplierOfferPriceTiers,
  supplierOffers,
} from "@/db/schema/catalog";
import { validateProductAttributesDetailed } from "./attribute-validation";
import {
  normalizeAvailabilityQuantity,
  resolveOfferAvailability,
  type OfferAvailabilitySource,
  type OfferAvailabilityStatus,
  type OfferAvailabilityView,
} from "./availability";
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
import { recordPublicOfferPriceSnapshots } from "@/modules/price-history/recording";
import { CatalogError } from "./errors";
import {
  createOfferSchema,
  updateOfferAvailabilitySchema,
  type CreateOfferInput,
  type UpdateOfferAvailabilityInput,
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
  availability: OfferAvailabilityView;
  tiers: NormalizedPriceTier[];
  createdAt: Date;
  updatedAt: Date;
};

export type OfferAvailabilityHistoryRecord = {
  id: string;
  offerId: string;
  supplierOrganizationId: string;
  actorUserId: string | null;
  previousStatus: OfferAvailabilityStatus | null;
  status: OfferAvailabilityStatus;
  previousQuantity: number | null;
  quantity: number | null;
  source: OfferAvailabilitySource;
  note: string | null;
  createdAt: Date;
};

export type OfferMutationContext = {
  actorUserId?: string | null;
  availabilitySource?: OfferAvailabilitySource;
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

const isSupplierOrganization = eq(organizations.isSupplier, true);
const isPublicSupplier = and(
  isSupplierOrganization,
  eq(organizations.status, "ACTIVE"),
);

export async function listSuppliers(
  db: Database,
  options?: { publicOnly?: boolean },
) {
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
    .where(options?.publicOnly ? isPublicSupplier : isSupplierOrganization)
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
  availabilityStatus: supplierOffers.availabilityStatus,
  availabilityQuantity: supplierOffers.availabilityQuantity,
  availabilityUpdatedAt: supplierOffers.availabilityUpdatedAt,
  availabilitySource: supplierOffers.availabilitySource,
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
    availabilityStatus: OfferAvailabilityStatus;
    availabilityQuantity: number | null;
    availabilityUpdatedAt: Date | null;
    availabilitySource: OfferAvailabilitySource;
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
      availability: resolveOfferAvailability({
        status: row.availabilityStatus,
        quantity: row.availabilityQuantity,
        updatedAt: row.availabilityUpdatedAt,
        source: row.availabilitySource,
      }),
      tiers: pricing.tiers,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

const isPublicOffer = and(eq(supplierOffers.isActive, true), isPublicSupplier);

export async function listOffers(
  db: Database | Transaction,
  filters?: {
    supplierOrganizationId?: string;
    productId?: string;
    priceMode?: "PUBLIC_PRICE" | "ON_QUOTE";
    activeOnly?: boolean;
    publicOnly?: boolean;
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
  if (filters?.publicOnly) {
    conditions.push(isPublicOffer);
  } else if (filters?.activeOnly) {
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
  options?: { publicOnly?: boolean },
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
        options?.publicOnly ? isPublicOffer : undefined,
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    throw new CatalogError("OFFER_NOT_FOUND", "Oferta não encontrada.", 404);
  }
  const [offer] = await hydrateOffers(db, rows);
  return offer;
}

async function assertProductAttributesValidForPublication(
  db: Database | Transaction,
  productId: string,
): Promise<void> {
  const [product] = await db
    .select({
      id: canonicalProducts.id,
      attributes: canonicalProducts.attributes,
      attributeSchema: categories.attributeSchema,
    })
    .from(canonicalProducts)
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .where(eq(canonicalProducts.id, productId))
    .limit(1);

  if (!product) {
    throw new CatalogError("PRODUCT_NOT_FOUND", "Produto não encontrado.", 404);
  }

  const issues = validateProductAttributesDetailed(
    product.attributes,
    product.attributeSchema,
  );
  if (issues.length > 0) {
    throw new CatalogError(
      "INVALID_ATTRIBUTES",
      `O produto vinculado possui atributos incompatíveis com a categoria: ${issues.map((issue) => issue.message).join(" ")}`,
      400,
      issues,
    );
  }
}

export async function createOffer(
  db: Database | Transaction,
  rawInput: CreateOfferInput,
  context?: OfferMutationContext,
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

  let productBaseUnit: BaseUnit;
  if (input.isActive) {
    await assertProductAttributesValidForPublication(db, input.productId);
    const [product] = await db
      .select({ baseUnit: canonicalProducts.baseUnit })
      .from(canonicalProducts)
      .where(eq(canonicalProducts.id, input.productId))
      .limit(1);
    productBaseUnit = product!.baseUnit;
  } else {
    const [product] = await db
      .select({
        id: canonicalProducts.id,
        baseUnit: canonicalProducts.baseUnit,
      })
      .from(canonicalProducts)
      .where(eq(canonicalProducts.id, input.productId))
      .limit(1);
    if (!product) {
      throw new CatalogError(
        "PRODUCT_NOT_FOUND",
        "Produto não encontrado.",
        404,
      );
    }
    productBaseUnit = product.baseUnit;
  }

  const availabilityProvided =
    input.availabilityStatus !== undefined ||
    input.availabilityQuantity !== undefined;
  const availabilityStatus: OfferAvailabilityStatus =
    input.availabilityStatus ?? "UNKNOWN";
  const availabilityQuantity = normalizeAvailabilityQuantity(
    availabilityStatus,
    input.availabilityQuantity,
  );
  const availabilitySource: OfferAvailabilitySource =
    context?.availabilitySource ?? "MANUAL";
  const availabilityUpdatedAt =
    availabilityProvided && availabilityStatus !== "UNKNOWN"
      ? new Date()
      : null;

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
        availabilityStatus,
        availabilityQuantity,
        availabilityUpdatedAt,
        availabilitySource,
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

    if (input.isActive && input.priceMode === "PUBLIC_PRICE") {
      await recordPublicOfferPriceSnapshots(tx, {
        offerId: created.id,
        productId: input.productId,
        supplierOrganizationId: input.supplierOrganizationId,
        baseUnit: productBaseUnit,
        packUnit: input.packUnit,
        packQuantity: input.packQuantity,
        minOrderQuantity: input.minOrderQuantity,
        referencePriceCents: input.referencePriceCents ?? null,
        tiers: input.tiers,
      });
    }

    if (availabilityProvided) {
      await tx.insert(supplierOfferAvailabilityHistory).values({
        offerId: created.id,
        supplierOrganizationId: input.supplierOrganizationId,
        actorUserId: context?.actorUserId ?? null,
        previousStatus: null,
        status: availabilityStatus,
        previousQuantity: null,
        quantity: availabilityQuantity,
        source: availabilitySource,
        note: input.availabilityNote ?? null,
      });
    }

    return created.id;
  });

  return getOfferById(db, offerId);
}

export async function updateOffer(
  db: Database | Transaction,
  id: string,
  input: UpdateOfferInput,
  context?: OfferMutationContext,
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

  const nextIsActive = input.isActive ?? existing.isActive;
  if (nextIsActive) {
    await assertProductAttributesValidForPublication(db, existing.productId);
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

  const availabilityChanged =
    input.availabilityStatus !== undefined ||
    input.availabilityQuantity !== undefined;
  const nextAvailabilitySource: OfferAvailabilitySource =
    context?.availabilitySource ?? "MANUAL";

  await db.transaction(async (tx) => {
    let previousAvailabilityStatus: OfferAvailabilityStatus =
      existing.availability.status;
    let previousAvailabilityQuantity: number | null = null;
    let nextAvailabilityStatus: OfferAvailabilityStatus =
      existing.availability.status;
    let nextAvailabilityQuantity: number | null = null;
    let nextAvailabilityUpdatedAt: Date | null = null;

    if (availabilityChanged) {
      const [currentAvailability] = await tx
        .select({
          availabilityStatus: supplierOffers.availabilityStatus,
          availabilityQuantity: supplierOffers.availabilityQuantity,
        })
        .from(supplierOffers)
        .where(eq(supplierOffers.id, id))
        .limit(1);

      previousAvailabilityStatus =
        currentAvailability?.availabilityStatus ?? existing.availability.status;
      previousAvailabilityQuantity =
        currentAvailability?.availabilityQuantity ?? null;
      nextAvailabilityStatus =
        input.availabilityStatus ?? previousAvailabilityStatus;
      const rawNextQuantity =
        input.availabilityQuantity !== undefined
          ? input.availabilityQuantity
          : previousAvailabilityQuantity;

      if (
        (nextAvailabilityStatus === "AVAILABLE" ||
          nextAvailabilityStatus === "LIMITED") &&
        rawNextQuantity === 0
      ) {
        throw new CatalogError(
          "INVALID_AVAILABILITY",
          "Quantidade deve ser maior que zero para disponibilidade AVAILABLE ou LIMITED.",
          400,
        );
      }

      nextAvailabilityQuantity = normalizeAvailabilityQuantity(
        nextAvailabilityStatus,
        rawNextQuantity,
      );
      nextAvailabilityUpdatedAt =
        nextAvailabilityStatus === "UNKNOWN" ? null : new Date();
    }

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
        ...(availabilityChanged
          ? {
              availabilityStatus: nextAvailabilityStatus,
              availabilityQuantity: nextAvailabilityQuantity,
              availabilityUpdatedAt: nextAvailabilityUpdatedAt,
              availabilitySource: nextAvailabilitySource,
            }
          : {}),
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

    if (availabilityChanged) {
      await tx.insert(supplierOfferAvailabilityHistory).values({
        offerId: id,
        supplierOrganizationId: existing.supplierOrganizationId,
        actorUserId: context?.actorUserId ?? null,
        previousStatus: previousAvailabilityStatus,
        status: nextAvailabilityStatus,
        previousQuantity: previousAvailabilityQuantity,
        quantity: nextAvailabilityQuantity,
        source: nextAvailabilitySource,
        note: input.availabilityNote ?? null,
      });
    }

    const pricingOrActivationChanged =
      input.priceMode !== undefined ||
      input.referencePriceCents !== undefined ||
      input.packUnit !== undefined ||
      input.packQuantity !== undefined ||
      input.minOrderQuantity !== undefined ||
      input.tiers !== undefined ||
      (nextIsActive && !existing.isActive);

    if (
      nextIsActive &&
      nextPriceMode === "PUBLIC_PRICE" &&
      pricingOrActivationChanged
    ) {
      await recordPublicOfferPriceSnapshots(tx, {
        offerId: id,
        productId: existing.productId,
        supplierOrganizationId: existing.supplierOrganizationId,
        baseUnit: existing.productBaseUnit,
        packUnit: input.packUnit ?? existing.packUnit,
        packQuantity: input.packQuantity ?? existing.packQuantity,
        minOrderQuantity: input.minOrderQuantity ?? existing.minOrderQuantity,
        referencePriceCents: nextRefPrice,
        tiers: nextTiers,
      });
    }
  });

  return getOfferById(db, id);
}

export async function updateOfferAvailability(
  db: Database | Transaction,
  id: string,
  rawInput: UpdateOfferAvailabilityInput,
  context?: { actorUserId?: string | null },
): Promise<{
  offer: SupplierOfferRecord;
  previousStatus: OfferAvailabilityStatus;
  previousQuantity: number | null;
  historyEntry: OfferAvailabilityHistoryRecord;
}> {
  const input = updateOfferAvailabilitySchema.parse(rawInput);
  const existing = await getOfferById(db, id);
  const nextQuantity = normalizeAvailabilityQuantity(
    input.status,
    input.quantity,
  );
  const updatedAt = input.status === "UNKNOWN" ? null : new Date();

  const { previousStatus, previousQuantity, historyEntry } =
    await db.transaction(async (tx) => {
      const [currentAvailability] = await tx
        .select({
          availabilityStatus: supplierOffers.availabilityStatus,
          availabilityQuantity: supplierOffers.availabilityQuantity,
        })
        .from(supplierOffers)
        .where(eq(supplierOffers.id, id))
        .limit(1);

      const prevStatus =
        currentAvailability?.availabilityStatus ?? existing.availability.status;
      const prevQuantity = currentAvailability?.availabilityQuantity ?? null;

      await tx
        .update(supplierOffers)
        .set({
          availabilityStatus: input.status,
          availabilityQuantity: nextQuantity,
          availabilityUpdatedAt: updatedAt,
          availabilitySource: input.source,
          updatedAt: new Date(),
        })
        .where(eq(supplierOffers.id, id));

      const [inserted] = await tx
        .insert(supplierOfferAvailabilityHistory)
        .values({
          offerId: id,
          supplierOrganizationId: existing.supplierOrganizationId,
          actorUserId: context?.actorUserId ?? null,
          previousStatus: prevStatus,
          status: input.status,
          previousQuantity: prevQuantity,
          quantity: nextQuantity,
          source: input.source,
          note: input.note ?? null,
        })
        .returning();

      return {
        previousStatus: prevStatus,
        previousQuantity: prevQuantity,
        historyEntry: inserted,
      };
    });

  const offer = await getOfferById(db, id);
  return {
    offer,
    previousStatus,
    previousQuantity,
    historyEntry,
  };
}

export async function listOfferAvailabilityHistory(
  db: Database | Transaction,
  offerId: string,
  limit = 50,
): Promise<OfferAvailabilityHistoryRecord[]> {
  await getOfferById(db, offerId);
  return db
    .select({
      id: supplierOfferAvailabilityHistory.id,
      offerId: supplierOfferAvailabilityHistory.offerId,
      supplierOrganizationId:
        supplierOfferAvailabilityHistory.supplierOrganizationId,
      actorUserId: supplierOfferAvailabilityHistory.actorUserId,
      previousStatus: supplierOfferAvailabilityHistory.previousStatus,
      status: supplierOfferAvailabilityHistory.status,
      previousQuantity: supplierOfferAvailabilityHistory.previousQuantity,
      quantity: supplierOfferAvailabilityHistory.quantity,
      source: supplierOfferAvailabilityHistory.source,
      note: supplierOfferAvailabilityHistory.note,
      createdAt: supplierOfferAvailabilityHistory.createdAt,
    })
    .from(supplierOfferAvailabilityHistory)
    .where(eq(supplierOfferAvailabilityHistory.offerId, offerId))
    .orderBy(desc(supplierOfferAvailabilityHistory.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export async function deleteOffer(db: Transaction, id: string): Promise<void> {
  await getOfferById(db, id);
  await db.delete(supplierOffers).where(eq(supplierOffers.id, id));
}
