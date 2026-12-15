import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db";
import {
  canonicalProducts,
  categories,
  productAliases,
  segments,
  type AttributeSchema,
} from "@/db/schema/catalog";
import {
  resolveRestriction,
  type DocumentType,
  type RestrictionInfo,
} from "@/modules/compliance/restriction";
import type { BaseUnit } from "./units";
import { CatalogError } from "./errors";
import {
  createProductSchema,
  updateProductSchema,
  type CreateProductInput,
  type UpdateProductInput,
} from "./schemas";

export type CanonicalProductRecord = {
  id: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  segmentId: string;
  segmentSlug: string;
  segmentName: string;
  name: string;
  brand: string | null;
  description: string | null;
  gtinEan: string | null;
  ncm: string | null;
  baseUnit: BaseUnit;
  attributes: Record<string, string | number | boolean>;
  restricted: boolean;
  requiredBuyerDocTypes: DocumentType[];
  restriction: RestrictionInfo;
  aliases: string[];
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Validates product attributes against a category's attribute_schema.
 * Extra attributes are allowed, but keys defined in the schema must match their type/options.
 */
export function validateProductAttributes(
  attributes: Record<string, string | number | boolean>,
  schema: AttributeSchema,
): string[] {
  const errors: string[] = [];
  for (const [key, value] of Object.entries(attributes)) {
    const def = schema[key];
    if (!def) continue;
    switch (def.type) {
      case "text":
        if (typeof value !== "string") {
          errors.push(`Atributo "${def.label}" deve ser texto.`);
        }
        break;
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          errors.push(`Atributo "${def.label}" deve ser numérico.`);
        }
        break;
      case "boolean":
        if (typeof value !== "boolean") {
          errors.push(`Atributo "${def.label}" deve ser verdadeiro ou falso.`);
        }
        break;
      case "select":
        if (
          typeof value !== "string" ||
          (def.options &&
            def.options.length > 0 &&
            !def.options.includes(value))
        ) {
          errors.push(
            `Atributo "${def.label}" deve ser uma das opções: ${(def.options ?? []).join(", ")}.`,
          );
        }
        break;
    }
  }
  return errors;
}

async function hydrateProducts(
  db: Database,
  rows: Array<{
    id: string;
    categoryId: string;
    categoryName: string;
    categorySlug: string;
    categoryRestrictionLevel: "NONE" | "RESTRICTED";
    categoryRequiredDocs: DocumentType[];
    segmentId: string;
    segmentSlug: string;
    segmentName: string;
    name: string;
    brand: string | null;
    description: string | null;
    gtinEan: string | null;
    ncm: string | null;
    baseUnit: BaseUnit;
    attributes: Record<string, string | number | boolean>;
    restricted: boolean;
    requiredBuyerDocTypes: DocumentType[];
    createdAt: Date;
    updatedAt: Date;
  }>,
): Promise<CanonicalProductRecord[]> {
  if (rows.length === 0) return [];
  const productIds = rows.map((r) => r.id);
  const aliasRows = await db
    .select({
      productId: productAliases.productId,
      alias: productAliases.alias,
    })
    .from(productAliases)
    .where(inArray(productAliases.productId, productIds));

  const aliasesByProduct = new Map<string, string[]>();
  for (const a of aliasRows) {
    const list = aliasesByProduct.get(a.productId) ?? [];
    list.push(a.alias);
    aliasesByProduct.set(a.productId, list);
  }

  return rows.map((row) => {
    const restriction = resolveRestriction(
      {
        restrictionLevel: row.categoryRestrictionLevel,
        requiredBuyerDocTypes: row.categoryRequiredDocs,
      },
      {
        restricted: row.restricted,
        requiredBuyerDocTypes: row.requiredBuyerDocTypes,
      },
    );
    return {
      id: row.id,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      categorySlug: row.categorySlug,
      segmentId: row.segmentId,
      segmentSlug: row.segmentSlug,
      segmentName: row.segmentName,
      name: row.name,
      brand: row.brand,
      description: row.description,
      gtinEan: row.gtinEan,
      ncm: row.ncm ? row.ncm.trim() : null,
      baseUnit: row.baseUnit,
      attributes: row.attributes,
      restricted: row.restricted,
      requiredBuyerDocTypes: row.requiredBuyerDocTypes,
      restriction,
      aliases: aliasesByProduct.get(row.id) ?? [],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

const productSelect = {
  id: canonicalProducts.id,
  categoryId: canonicalProducts.categoryId,
  categoryName: categories.name,
  categorySlug: categories.slug,
  categoryRestrictionLevel: categories.restrictionLevel,
  categoryRequiredDocs: categories.requiredBuyerDocTypes,
  segmentId: segments.id,
  segmentSlug: segments.slug,
  segmentName: segments.name,
  name: canonicalProducts.name,
  brand: canonicalProducts.brand,
  description: canonicalProducts.description,
  gtinEan: canonicalProducts.gtinEan,
  ncm: canonicalProducts.ncm,
  baseUnit: canonicalProducts.baseUnit,
  attributes: canonicalProducts.attributes,
  restricted: canonicalProducts.restricted,
  requiredBuyerDocTypes: canonicalProducts.requiredBuyerDocTypes,
  createdAt: canonicalProducts.createdAt,
  updatedAt: canonicalProducts.updatedAt,
};

export async function listProducts(
  db: Database,
  filters?: { categoryId?: string; segmentSlug?: string; gtinEan?: string },
): Promise<CanonicalProductRecord[]> {
  const rows = await db
    .select(productSelect)
    .from(canonicalProducts)
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .orderBy(asc(canonicalProducts.name));

  const filtered = rows.filter((row) => {
    if (filters?.categoryId && row.categoryId !== filters.categoryId)
      return false;
    if (filters?.segmentSlug && row.segmentSlug !== filters.segmentSlug)
      return false;
    if (filters?.gtinEan && row.gtinEan !== filters.gtinEan) return false;
    return true;
  });

  return hydrateProducts(db, filtered);
}

export async function getProductById(
  db: Database,
  id: string,
): Promise<CanonicalProductRecord> {
  const rows = await db
    .select(productSelect)
    .from(canonicalProducts)
    .innerJoin(categories, eq(canonicalProducts.categoryId, categories.id))
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(eq(canonicalProducts.id, id))
    .limit(1);

  if (rows.length === 0) {
    throw new CatalogError("PRODUCT_NOT_FOUND", "Produto não encontrado.", 404);
  }
  const [product] = await hydrateProducts(db, rows);
  return product;
}

export async function createProduct(
  db: Database,
  rawInput: CreateProductInput,
): Promise<CanonicalProductRecord> {
  const input = createProductSchema.parse(rawInput);

  const [category] = await db
    .select({
      id: categories.id,
      attributeSchema: categories.attributeSchema,
    })
    .from(categories)
    .where(eq(categories.id, input.categoryId))
    .limit(1);

  if (!category) {
    throw new CatalogError(
      "CATEGORY_NOT_FOUND",
      "Categoria não encontrada.",
      404,
    );
  }

  const attrErrors = validateProductAttributes(
    input.attributes,
    category.attributeSchema,
  );
  if (attrErrors.length > 0) {
    throw new CatalogError(
      "INVALID_ATTRIBUTES",
      attrErrors.join(" "),
      400,
      attrErrors,
    );
  }

  const productId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(canonicalProducts)
      .values({
        categoryId: input.categoryId,
        name: input.name,
        brand: input.brand ?? null,
        description: input.description ?? null,
        gtinEan: input.gtinEan ?? null,
        ncm: input.ncm ?? null,
        baseUnit: input.baseUnit,
        attributes: input.attributes,
        restricted: input.restricted,
        requiredBuyerDocTypes: Array.from(new Set(input.requiredBuyerDocTypes)),
      })
      .returning({ id: canonicalProducts.id });

    const uniqueAliases = Array.from(
      new Set(input.aliases.map((a) => a.trim()).filter(Boolean)),
    );
    if (uniqueAliases.length > 0) {
      await tx.insert(productAliases).values(
        uniqueAliases.map((alias) => ({
          productId: created.id,
          alias,
        })),
      );
    }

    return created.id;
  });

  return getProductById(db, productId);
}

export async function updateProduct(
  db: Database,
  id: string,
  rawInput: UpdateProductInput,
): Promise<CanonicalProductRecord> {
  const input = updateProductSchema.parse(rawInput);
  const existing = await getProductById(db, id);
  const targetCategoryId = input.categoryId ?? existing.categoryId;

  const [category] = await db
    .select({
      id: categories.id,
      attributeSchema: categories.attributeSchema,
    })
    .from(categories)
    .where(eq(categories.id, targetCategoryId))
    .limit(1);

  if (!category) {
    throw new CatalogError(
      "CATEGORY_NOT_FOUND",
      "Categoria não encontrada.",
      404,
    );
  }

  if (input.attributes !== undefined) {
    const attrErrors = validateProductAttributes(
      input.attributes,
      category.attributeSchema,
    );
    if (attrErrors.length > 0) {
      throw new CatalogError(
        "INVALID_ATTRIBUTES",
        attrErrors.join(" "),
        400,
        attrErrors,
      );
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(canonicalProducts)
      .set({
        ...(input.categoryId !== undefined
          ? { categoryId: input.categoryId }
          : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.brand !== undefined ? { brand: input.brand } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.gtinEan !== undefined ? { gtinEan: input.gtinEan } : {}),
        ...(input.ncm !== undefined ? { ncm: input.ncm } : {}),
        ...(input.baseUnit !== undefined ? { baseUnit: input.baseUnit } : {}),
        ...(input.attributes !== undefined
          ? { attributes: input.attributes }
          : {}),
        ...(input.restricted !== undefined
          ? { restricted: input.restricted }
          : {}),
        ...(input.requiredBuyerDocTypes !== undefined
          ? {
              requiredBuyerDocTypes: Array.from(
                new Set(input.requiredBuyerDocTypes),
              ),
            }
          : {}),
      })
      .where(eq(canonicalProducts.id, id));

    if (input.aliases !== undefined) {
      await tx.delete(productAliases).where(eq(productAliases.productId, id));
      const uniqueAliases = Array.from(
        new Set(input.aliases.map((a) => a.trim()).filter(Boolean)),
      );
      if (uniqueAliases.length > 0) {
        await tx.insert(productAliases).values(
          uniqueAliases.map((alias) => ({
            productId: id,
            alias,
          })),
        );
      }
    }
  });

  return getProductById(db, id);
}

export async function deleteProduct(db: Database, id: string): Promise<void> {
  await getProductById(db, id);
  await db.delete(canonicalProducts).where(eq(canonicalProducts.id, id));
}
