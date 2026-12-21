import { asc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db";
import {
  canonicalProducts,
  categories,
  segments,
  type AttributeSchema,
} from "@/db/schema/catalog";
import type { DocumentType } from "@/modules/compliance/restriction";
import { validateProductAttributesDetailed } from "./attribute-validation";
import { CatalogError } from "./errors";
import {
  createCategorySchema,
  updateCategorySchema,
  type CreateCategoryInput,
  type UpdateCategoryInput,
} from "./schemas";

export type CategoryRecord = {
  id: string;
  segmentId: string;
  segmentSlug?: string;
  segmentName?: string;
  parentId: string | null;
  slug: string;
  name: string;
  attributeSchema: AttributeSchema;
  restrictionLevel: "NONE" | "RESTRICTED";
  requiredBuyerDocTypes: DocumentType[];
  incompatibleProductCount?: number;
  incompatibleProductIds?: string[];
  checkedProductCount?: number;
  createdAt: Date;
  updatedAt: Date;
};

export type CategoryTreeNode = CategoryRecord & {
  depth: number;
  path: string[];
  children: CategoryTreeNode[];
};

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export type TreeNode<T> = T & {
  depth: number;
  path: string[];
  children: TreeNode<T>[];
};

/**
 * Builds a nested category tree from a flat list of categories.
 * Categories whose parent is absent from the list are treated as roots.
 */
export function buildCategoryTree<
  T extends { id: string; parentId: string | null; name: string },
>(items: readonly T[]): TreeNode<T>[] {
  const byId = new Map<string, TreeNode<T>>();
  for (const item of items) {
    byId.set(item.id, { ...item, depth: 0, path: [item.name], children: [] });
  }

  const roots: TreeNode<T>[] = [];
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId) && node.parentId !== node.id) {
      byId.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortAndAnnotate = (
    nodes: TreeNode<T>[],
    depth: number,
    prefix: string[],
  ) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    for (const node of nodes) {
      node.depth = depth;
      node.path = [...prefix, node.name];
      sortAndAnnotate(node.children, depth + 1, node.path);
    }
  };

  sortAndAnnotate(roots, 0, []);
  return roots;
}

/**
 * Checks whether setting `categoryId`'s parent to `newParentId` would create a cycle.
 */
export function wouldCreateCategoryCycle(
  items: ReadonlyArray<{ id: string; parentId: string | null }>,
  categoryId: string,
  newParentId: string | null,
): boolean {
  if (!newParentId) return false;
  if (newParentId === categoryId) return true;

  const parentById = new Map(items.map((item) => [item.id, item.parentId]));
  let current: string | null | undefined = newParentId;
  const visited = new Set<string>();
  while (current) {
    if (current === categoryId) return true;
    if (visited.has(current)) return true;
    visited.add(current);
    current = parentById.get(current) ?? null;
  }
  return false;
}

/**
 * Returns `rootCategoryId` and all of its descendant category IDs.
 */
export function collectDescendantCategoryIds(
  items: ReadonlyArray<{ id: string; parentId: string | null }>,
  rootCategoryId: string,
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const item of items) {
    if (item.parentId) {
      const list = childrenByParent.get(item.parentId) ?? [];
      list.push(item.id);
      childrenByParent.set(item.parentId, list);
    }
  }

  const result: string[] = [];
  const queue = [rootCategoryId];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    result.push(current);
    for (const childId of childrenByParent.get(current) ?? []) {
      queue.push(childId);
    }
  }
  return result;
}

export type SegmentWithCategories = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isRegulated: boolean;
  categories: Array<{
    id: string;
    slug: string;
    name: string;
    restrictionLevel: "NONE" | "RESTRICTED";
    requiredBuyerDocTypes: DocumentType[];
    productCount: number;
  }>;
};

export async function listSegmentsWithCategories(
  db: Database,
): Promise<SegmentWithCategories[]> {
  const [segmentRows, categoryRows, productCounts] = await Promise.all([
    listSegments(db),
    listCategories(db),
    db
      .select({
        categoryId: canonicalProducts.categoryId,
        count: sql<number>`count(*)::int`,
      })
      .from(canonicalProducts)
      .groupBy(canonicalProducts.categoryId),
  ]);

  const countByCategory = new Map(
    productCounts.map((row) => [row.categoryId, row.count]),
  );
  const categoriesBySegment = new Map<
    string,
    SegmentWithCategories["categories"]
  >();
  for (const category of categoryRows) {
    const list = categoriesBySegment.get(category.segmentId) ?? [];
    list.push({
      id: category.id,
      slug: category.slug,
      name: category.name,
      restrictionLevel: category.restrictionLevel,
      requiredBuyerDocTypes: category.requiredBuyerDocTypes,
      productCount: countByCategory.get(category.id) ?? 0,
    });
    categoriesBySegment.set(category.segmentId, list);
  }

  return segmentRows.map((segment) => ({
    ...segment,
    categories: categoriesBySegment.get(segment.id) ?? [],
  }));
}

export async function listSegments(db: Database) {
  return db
    .select({
      id: segments.id,
      slug: segments.slug,
      name: segments.name,
      description: segments.description,
      isRegulated: segments.isRegulated,
    })
    .from(segments)
    .orderBy(asc(segments.name));
}

export async function listCategories(
  db: Database,
  filters?: { segmentId?: string; segmentSlug?: string },
): Promise<CategoryRecord[]> {
  const rows = await db
    .select({
      id: categories.id,
      segmentId: categories.segmentId,
      segmentSlug: segments.slug,
      segmentName: segments.name,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      attributeSchema: categories.attributeSchema,
      restrictionLevel: categories.restrictionLevel,
      requiredBuyerDocTypes: categories.requiredBuyerDocTypes,
      createdAt: categories.createdAt,
      updatedAt: categories.updatedAt,
    })
    .from(categories)
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .orderBy(asc(segments.name), asc(categories.name));

  return rows.filter((row) => {
    if (filters?.segmentId && row.segmentId !== filters.segmentId) return false;
    if (filters?.segmentSlug && row.segmentSlug !== filters.segmentSlug)
      return false;
    return true;
  });
}

export async function getCategoryTree(
  db: Database,
  filters?: { segmentId?: string; segmentSlug?: string },
): Promise<CategoryTreeNode[]> {
  const flat = await listCategories(db, filters);
  return buildCategoryTree(flat) as CategoryTreeNode[];
}

export async function getCategoryById(
  db: Database,
  id: string,
): Promise<CategoryRecord> {
  const [row] = await db
    .select({
      id: categories.id,
      segmentId: categories.segmentId,
      segmentSlug: segments.slug,
      segmentName: segments.name,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      attributeSchema: categories.attributeSchema,
      restrictionLevel: categories.restrictionLevel,
      requiredBuyerDocTypes: categories.requiredBuyerDocTypes,
      createdAt: categories.createdAt,
      updatedAt: categories.updatedAt,
    })
    .from(categories)
    .innerJoin(segments, eq(categories.segmentId, segments.id))
    .where(eq(categories.id, id))
    .limit(1);

  if (!row) {
    throw new CatalogError(
      "CATEGORY_NOT_FOUND",
      "Categoria não encontrada.",
      404,
    );
  }
  return row;
}

export async function createCategory(
  db: Database,
  rawInput: CreateCategoryInput,
): Promise<CategoryRecord> {
  const input = createCategorySchema.parse(rawInput);

  const [seg] = await db
    .select({ id: segments.id })
    .from(segments)
    .where(eq(segments.id, input.segmentId))
    .limit(1);
  if (!seg) {
    throw new CatalogError(
      "SEGMENT_NOT_FOUND",
      "Segmento não encontrado.",
      404,
    );
  }

  if (input.parentId) {
    const [parent] = await db
      .select({ id: categories.id, segmentId: categories.segmentId })
      .from(categories)
      .where(eq(categories.id, input.parentId))
      .limit(1);
    if (!parent) {
      throw new CatalogError(
        "PARENT_CATEGORY_NOT_FOUND",
        "Categoria pai não encontrada.",
        404,
      );
    }
    if (parent.segmentId !== input.segmentId) {
      throw new CatalogError(
        "CROSS_SEGMENT_PARENT",
        "A categoria pai precisa pertencer ao mesmo segmento.",
        400,
      );
    }
  }

  const slug = input.slug || slugify(input.name);
  if (!slug) {
    throw new CatalogError(
      "INVALID_SLUG",
      "Não foi possível gerar um slug válido para a categoria.",
      400,
    );
  }

  const requiredDocs =
    input.restrictionLevel === "RESTRICTED"
      ? Array.from(new Set(input.requiredBuyerDocTypes))
      : [];

  const [created] = await db
    .insert(categories)
    .values({
      segmentId: input.segmentId,
      parentId: input.parentId ?? null,
      slug,
      name: input.name,
      attributeSchema: input.attributeSchema,
      restrictionLevel: input.restrictionLevel,
      requiredBuyerDocTypes: requiredDocs,
    })
    .returning({ id: categories.id });

  return getCategoryById(db, created.id);
}

export async function updateCategory(
  db: Database,
  id: string,
  rawInput: UpdateCategoryInput,
): Promise<CategoryRecord> {
  const input = updateCategorySchema.parse(rawInput);
  const existing = await getCategoryById(db, id);

  if (input.parentId !== undefined && input.parentId !== existing.parentId) {
    const segmentCategories = await listCategories(db, {
      segmentId: existing.segmentId,
    });
    if (input.parentId !== null) {
      const parent = segmentCategories.find((c) => c.id === input.parentId);
      if (!parent) {
        throw new CatalogError(
          "PARENT_CATEGORY_NOT_FOUND",
          "Categoria pai não encontrada neste segmento.",
          400,
        );
      }
      if (wouldCreateCategoryCycle(segmentCategories, id, input.parentId)) {
        throw new CatalogError(
          "CATEGORY_CYCLE",
          "Alteração geraria um ciclo na árvore de categorias.",
          400,
        );
      }
    }
  }

  const nextRestrictionLevel =
    input.restrictionLevel ?? existing.restrictionLevel;
  const nextRequiredDocs =
    nextRestrictionLevel === "NONE"
      ? []
      : Array.from(
          new Set(
            input.requiredBuyerDocTypes ?? existing.requiredBuyerDocTypes,
          ),
        );

  const incompatibleProductIds: string[] = [];
  let checkedProductCount = 0;

  await db.transaction(async (tx) => {
    await tx
      .update(categories)
      .set({
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.attributeSchema !== undefined
          ? { attributeSchema: input.attributeSchema }
          : {}),
        restrictionLevel: nextRestrictionLevel,
        requiredBuyerDocTypes: nextRequiredDocs,
      })
      .where(eq(categories.id, id));

    if (input.attributeSchema !== undefined) {
      const checkedAt = new Date();
      const existingProducts = await tx
        .select({
          id: canonicalProducts.id,
          attributes: canonicalProducts.attributes,
        })
        .from(canonicalProducts)
        .where(eq(canonicalProducts.categoryId, id));

      checkedProductCount = existingProducts.length;
      for (const product of existingProducts) {
        const issues = validateProductAttributesDetailed(
          product.attributes,
          input.attributeSchema,
        );
        if (issues.length > 0) {
          incompatibleProductIds.push(product.id);
        }
        await tx
          .update(canonicalProducts)
          .set({
            attributeSchemaIssues: issues,
            attributeSchemaCheckedAt: checkedAt,
          })
          .where(eq(canonicalProducts.id, product.id));
      }
    }
  });

  const updated = await getCategoryById(db, id);
  if (input.attributeSchema !== undefined) {
    return {
      ...updated,
      checkedProductCount,
      incompatibleProductCount: incompatibleProductIds.length,
      incompatibleProductIds,
    };
  }
  return updated;
}

export async function deleteCategory(db: Database, id: string): Promise<void> {
  await getCategoryById(db, id);
  await db.delete(categories).where(eq(categories.id, id));
}
