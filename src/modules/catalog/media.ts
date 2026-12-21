import "server-only";

import { and, asc, desc, eq, ne, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Database } from "@/db";
import {
  canonicalProducts,
  organizations,
  privateStorageObjects,
  productMedia,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import {
  createPrivateStorage,
  deleteStoredObjectKey,
  readStoredObjectKey,
  StorageError,
  type StorageMime,
} from "@/modules/storage";
import { canManageSupplierCatalog } from "./access";
import { CatalogError } from "./errors";
import {
  attachProductMediaUrlSchema,
  moderateProductMediaSchema,
  PRODUCT_MEDIA_MIMES,
  updateProductMediaSchema,
  uploadProductMediaMetadataSchema,
  validateAuthorizedMediaUrl,
  type AttachProductMediaUrlInput,
  type ModerateProductMediaInput,
  type ProductMediaMime,
  type ProductMediaReviewStatus,
  type ProductMediaScope,
  type ProductMediaSourceType,
  type UpdateProductMediaInput,
  type UploadProductMediaMetadataInput,
} from "./media-schemas";

export const PRODUCT_MEDIA_ENTITY_TYPE = "product_media";
const DEFAULT_RETENTION_DAYS = 365 * 5;

const mimeExtensions: Record<ProductMediaMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export type ProductMediaRecord = {
  id: string;
  productId: string;
  productName?: string;
  organizationId: string;
  organizationName?: string;
  scope: ProductMediaScope;
  sourceType: ProductMediaSourceType;
  mime: ProductMediaMime;
  mediaKind: "IMAGE" | "DOCUMENT";
  sortOrder: number;
  altText: string;
  provenance: string;
  license: string;
  reviewStatus: ProductMediaReviewStatus;
  reviewNote: string | null;
  sizeBytes: number | null;
  contentUrl: string | null;
  createdByUserId: string;
  reviewedByUserId: string | null;
  reviewedByName?: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type AuditContext = {
  correlationId?: string | null;
  ip?: string | null;
};

function isPlatformAdmin(viewer: Viewer | null | undefined): boolean {
  return Boolean(viewer?.isPlatformAdmin);
}

export function canUploadProductMedia(
  viewer: Viewer | null | undefined,
): boolean {
  return Boolean(
    viewer && (isPlatformAdmin(viewer) || canManageSupplierCatalog(viewer)),
  );
}

function resolveRetentionDate(now: Date = new Date()): Date {
  const configured = Number(
    process.env.PRODUCT_MEDIA_RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS,
  );
  const days =
    Number.isFinite(configured) && configured >= 1 && configured <= 3650
      ? Math.floor(configured)
      : DEFAULT_RETENTION_DAYS;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

function buildContentUrl(row: {
  id: string;
  productId: string;
  sourceType: ProductMediaSourceType;
  storageObjectId: string | null;
  externalUrl: string | null;
  reviewStatus: ProductMediaReviewStatus;
  retainUntil?: Date | null;
}): string | null {
  if (row.reviewStatus === "REMOVED") return null;
  if (row.sourceType === "UPLOAD") {
    if (!row.storageObjectId) return null;
    if (row.retainUntil && row.retainUntil.getTime() <= Date.now()) {
      return null;
    }
    return `/api/products/${row.productId}/media/${row.id}/file`;
  }
  return row.externalUrl;
}

function mapMediaRow(row: {
  id: string;
  productId: string;
  productName?: string;
  organizationId: string;
  organizationName?: string;
  scope: ProductMediaScope;
  sourceType: ProductMediaSourceType;
  storageObjectId: string | null;
  externalUrl: string | null;
  mime: StorageMime;
  sortOrder: number;
  altText: string;
  provenance: string;
  license: string;
  reviewStatus: ProductMediaReviewStatus;
  reviewNote: string | null;
  sizeBytes: number | null;
  retainUntil?: Date | null;
  createdByUserId: string;
  reviewedByUserId: string | null;
  reviewedByName?: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ProductMediaRecord {
  const mime = PRODUCT_MEDIA_MIMES.includes(row.mime as ProductMediaMime)
    ? (row.mime as ProductMediaMime)
    : "application/pdf";
  return {
    id: row.id,
    productId: row.productId,
    ...(row.productName !== undefined ? { productName: row.productName } : {}),
    organizationId: row.organizationId,
    ...(row.organizationName !== undefined
      ? { organizationName: row.organizationName }
      : {}),
    scope: row.scope,
    sourceType: row.sourceType,
    mime,
    mediaKind: mime === "application/pdf" ? "DOCUMENT" : "IMAGE",
    sortOrder: row.sortOrder,
    altText: row.altText,
    provenance: row.provenance,
    license: row.license,
    reviewStatus: row.reviewStatus,
    reviewNote: row.reviewNote,
    sizeBytes: row.sizeBytes,
    contentUrl: buildContentUrl(row),
    createdByUserId: row.createdByUserId,
    reviewedByUserId: row.reviewedByUserId,
    ...(row.reviewedByName !== undefined
      ? { reviewedByName: row.reviewedByName }
      : {}),
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function assertUuid(id: string, label: string): string {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) {
    throw new CatalogError("INVALID_IDENTIFIER", `${label} inválido.`, 400);
  }
  return parsed.data;
}

async function assertProductExists(db: Database, productId: string) {
  const [product] = await db
    .select({ id: canonicalProducts.id })
    .from(canonicalProducts)
    .where(eq(canonicalProducts.id, productId))
    .limit(1);
  if (!product) {
    throw new CatalogError("PRODUCT_NOT_FOUND", "Produto não encontrado.", 404);
  }
}

function resolveWriteScope(
  viewer: Viewer,
  requestedScope?: ProductMediaScope,
): ProductMediaScope {
  if (isPlatformAdmin(viewer)) {
    return requestedScope ?? "GLOBAL";
  }
  if (!canManageSupplierCatalog(viewer)) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas fornecedores autorizados ou administradores podem gerenciar mídia de produto.",
      403,
    );
  }
  if (requestedScope === "GLOBAL") {
    throw new CatalogError(
      "FORBIDDEN",
      "Mídia de uma empresa não pode sobrescrever ou publicar conteúdo global sem permissão de administrador.",
      403,
    );
  }
  return "TENANT";
}

export function createProductMediaStorage() {
  return createPrivateStorage(
    async (viewer, entity, operation) => {
      if (entity.type !== PRODUCT_MEDIA_ENTITY_TYPE) return false;
      if (operation === "upload" || operation === "delete") {
        return canUploadProductMedia(viewer);
      }
      return true;
    },
    async (bytes, mime) => {
      if (bytes.byteLength === 0) return "REJECTED";
      if (!PRODUCT_MEDIA_MIMES.includes(mime as ProductMediaMime)) {
        return "REJECTED";
      }
      if (mime === "application/pdf") {
        // Basic structural guard: reject tiny truncated payloads.
        return bytes.byteLength >= 8 ? "CLEAN" : "REJECTED";
      }
      return bytes.byteLength >= 12 ? "CLEAN" : "REJECTED";
    },
    { allowedMimes: PRODUCT_MEDIA_MIMES },
  );
}

export async function listProductMediaForViewer(
  db: Database,
  productId: string,
  viewer: Viewer,
): Promise<ProductMediaRecord[]> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  await assertProductExists(db, validProductId);

  const admin = isPlatformAdmin(viewer);
  const visibilityFilter = admin
    ? eq(productMedia.productId, validProductId)
    : and(
        eq(productMedia.productId, validProductId),
        ne(productMedia.reviewStatus, "REMOVED"),
        or(
          and(
            eq(productMedia.scope, "GLOBAL"),
            eq(productMedia.reviewStatus, "APPROVED"),
          ),
          eq(productMedia.organizationId, viewer.organizationId),
        ),
      );

  const rows = await db
    .select({
      id: productMedia.id,
      productId: productMedia.productId,
      organizationId: productMedia.organizationId,
      organizationName: organizations.legalName,
      scope: productMedia.scope,
      sourceType: productMedia.sourceType,
      storageObjectId: productMedia.storageObjectId,
      externalUrl: productMedia.externalUrl,
      mime: productMedia.mime,
      sortOrder: productMedia.sortOrder,
      altText: productMedia.altText,
      provenance: productMedia.provenance,
      license: productMedia.license,
      reviewStatus: productMedia.reviewStatus,
      reviewNote: productMedia.reviewNote,
      sizeBytes: privateStorageObjects.sizeBytes,
      retainUntil: privateStorageObjects.retainUntil,
      createdByUserId: productMedia.createdByUserId,
      reviewedByUserId: productMedia.reviewedByUserId,
      reviewedAt: productMedia.reviewedAt,
      createdAt: productMedia.createdAt,
      updatedAt: productMedia.updatedAt,
    })
    .from(productMedia)
    .innerJoin(organizations, eq(productMedia.organizationId, organizations.id))
    .leftJoin(
      privateStorageObjects,
      eq(productMedia.storageObjectId, privateStorageObjects.id),
    )
    .where(visibilityFilter)
    .orderBy(asc(productMedia.sortOrder), asc(productMedia.createdAt));

  return rows.map(mapMediaRow);
}

export async function listProductMediaForAdmin(
  db: Database,
  filters?: {
    reviewStatus?: ProductMediaReviewStatus;
    scope?: ProductMediaScope;
    productId?: string;
  },
): Promise<ProductMediaRecord[]> {
  const conditions = [];
  if (filters?.reviewStatus) {
    conditions.push(eq(productMedia.reviewStatus, filters.reviewStatus));
  }
  if (filters?.scope) {
    conditions.push(eq(productMedia.scope, filters.scope));
  }
  if (filters?.productId) {
    conditions.push(
      eq(
        productMedia.productId,
        assertUuid(filters.productId, "Identificador do produto"),
      ),
    );
  }

  const rows = await db
    .select({
      id: productMedia.id,
      productId: productMedia.productId,
      productName: canonicalProducts.name,
      organizationId: productMedia.organizationId,
      organizationName: organizations.legalName,
      scope: productMedia.scope,
      sourceType: productMedia.sourceType,
      storageObjectId: productMedia.storageObjectId,
      externalUrl: productMedia.externalUrl,
      mime: productMedia.mime,
      sortOrder: productMedia.sortOrder,
      altText: productMedia.altText,
      provenance: productMedia.provenance,
      license: productMedia.license,
      reviewStatus: productMedia.reviewStatus,
      reviewNote: productMedia.reviewNote,
      sizeBytes: privateStorageObjects.sizeBytes,
      retainUntil: privateStorageObjects.retainUntil,
      createdByUserId: productMedia.createdByUserId,
      reviewedByUserId: productMedia.reviewedByUserId,
      reviewedByName: users.name,
      reviewedAt: productMedia.reviewedAt,
      createdAt: productMedia.createdAt,
      updatedAt: productMedia.updatedAt,
    })
    .from(productMedia)
    .innerJoin(
      canonicalProducts,
      eq(productMedia.productId, canonicalProducts.id),
    )
    .innerJoin(organizations, eq(productMedia.organizationId, organizations.id))
    .leftJoin(
      privateStorageObjects,
      eq(productMedia.storageObjectId, privateStorageObjects.id),
    )
    .leftJoin(users, eq(productMedia.reviewedByUserId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(productMedia.createdAt), asc(productMedia.sortOrder));

  return rows.map(mapMediaRow);
}

export async function uploadProductMedia(
  db: Database,
  viewer: Viewer,
  productId: string,
  file: File,
  rawInput: UploadProductMediaMetadataInput,
  audit?: AuditContext,
): Promise<ProductMediaRecord> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const input = uploadProductMediaMetadataSchema.parse(rawInput);
  const scope = resolveWriteScope(viewer, input.scope);
  await assertProductExists(db, validProductId);

  const storage = createProductMediaStorage();
  const entity = { type: PRODUCT_MEDIA_ENTITY_TYPE, id: validProductId };
  let stored;
  try {
    stored = await storage.upload(entity, file, resolveRetentionDate());
  } catch (error) {
    if (error instanceof StorageError) {
      throw new CatalogError("STORAGE_ERROR", error.message, error.status);
    }
    throw error;
  }

  const autoApprove = isPlatformAdmin(viewer) && scope === "GLOBAL";
  const now = new Date();

  try {
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(productMedia)
        .values({
          productId: validProductId,
          organizationId: viewer.organizationId,
          scope,
          sourceType: "UPLOAD",
          storageObjectId: stored.id,
          externalUrl: null,
          mime: stored.mime,
          sortOrder: input.sortOrder,
          altText: input.altText,
          provenance: input.provenance,
          license: input.license,
          reviewStatus: autoApprove ? "APPROVED" : "PENDING",
          reviewNote: null,
          createdByUserId: viewer.userId,
          reviewedByUserId: autoApprove ? viewer.userId : null,
          reviewedAt: autoApprove ? now : null,
        })
        .returning();

      await recordAuditEvent(tx, {
        organizationId: viewer.organizationId,
        actorUserId: viewer.userId,
        action: "product_media.uploaded",
        entityType: PRODUCT_MEDIA_ENTITY_TYPE,
        entityId: row.id,
        outcome: "SUCCESS",
        source: isPlatformAdmin(viewer) ? "ADMIN" : "API",
        correlationId: audit?.correlationId,
        ip: audit?.ip,
        metadata: {
          productId: validProductId,
          scope,
          mime: stored.mime,
          sizeBytes: stored.sizeBytes,
          reviewStatus: row.reviewStatus,
        },
      });

      return row;
    });

    return mapMediaRow({
      ...created,
      sizeBytes: stored.sizeBytes,
      retainUntil: stored.retainUntil,
    });
  } catch (error) {
    try {
      await storage.delete(entity, stored.id);
    } catch {
      // Preserve primary error
    }
    throw error;
  }
}

export async function attachAuthorizedProductMediaUrl(
  db: Database,
  viewer: Viewer,
  productId: string,
  rawInput: AttachProductMediaUrlInput,
  audit?: AuditContext,
): Promise<ProductMediaRecord> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const input = attachProductMediaUrlSchema.parse(rawInput);
  const scope = resolveWriteScope(viewer, input.scope);
  await assertProductExists(db, validProductId);

  const urlCheck = validateAuthorizedMediaUrl(input.externalUrl);
  if (!urlCheck.ok) {
    throw new CatalogError("UNAUTHORIZED_MEDIA_URL", urlCheck.message, 400);
  }

  const autoApprove = isPlatformAdmin(viewer) && scope === "GLOBAL";
  const now = new Date();

  const [created] = await db
    .insert(productMedia)
    .values({
      productId: validProductId,
      organizationId: viewer.organizationId,
      scope,
      sourceType: "AUTHORIZED_URL",
      storageObjectId: null,
      externalUrl: urlCheck.normalizedUrl,
      mime: input.mime,
      sortOrder: input.sortOrder,
      altText: input.altText,
      provenance: input.provenance,
      license: input.license,
      reviewStatus: autoApprove ? "APPROVED" : "PENDING",
      reviewNote: null,
      createdByUserId: viewer.userId,
      reviewedByUserId: autoApprove ? viewer.userId : null,
      reviewedAt: autoApprove ? now : null,
    })
    .returning();

  await recordAuditEvent(db, {
    organizationId: viewer.organizationId,
    actorUserId: viewer.userId,
    action: "product_media.url_attached",
    entityType: PRODUCT_MEDIA_ENTITY_TYPE,
    entityId: created.id,
    outcome: "SUCCESS",
    source: isPlatformAdmin(viewer) ? "ADMIN" : "API",
    correlationId: audit?.correlationId,
    ip: audit?.ip,
    metadata: {
      productId: validProductId,
      scope,
      mime: input.mime,
      reviewStatus: created.reviewStatus,
    },
  });

  return mapMediaRow({
    ...created,
    sizeBytes: null,
  });
}

export async function updateProductMedia(
  db: Database,
  viewer: Viewer,
  productId: string,
  mediaId: string,
  rawInput: UpdateProductMediaInput,
  audit?: AuditContext,
): Promise<ProductMediaRecord> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const validMediaId = assertUuid(mediaId, "Identificador da mídia");
  const input = updateProductMediaSchema.parse(rawInput);

  const admin = isPlatformAdmin(viewer);
  if (!admin && !canManageSupplierCatalog(viewer)) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas fornecedores autorizados ou administradores podem editar mídia de produto.",
      403,
    );
  }

  const [existing] = await db
    .select()
    .from(productMedia)
    .where(
      and(
        eq(productMedia.id, validMediaId),
        eq(productMedia.productId, validProductId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Mídia não encontrada.", 404);
  }

  if (!admin) {
    if (existing.scope === "GLOBAL") {
      throw new CatalogError(
        "FORBIDDEN",
        "Mídia global do catálogo não pode ser alterada por um tenant sem permissão.",
        403,
      );
    }
    if (existing.organizationId !== viewer.organizationId) {
      throw new CatalogError("MEDIA_NOT_FOUND", "Mídia não encontrada.", 404);
    }
    if (existing.reviewStatus === "REMOVED") {
      throw new CatalogError(
        "MEDIA_REMOVED",
        "Mídia removida pela moderação não pode ser editada.",
        409,
      );
    }
  }

  const contentChanged =
    input.altText !== undefined ||
    input.provenance !== undefined ||
    input.license !== undefined;
  const resetToPending = !admin && contentChanged;

  const updateCondition = admin
    ? eq(productMedia.id, existing.id)
    : and(
        eq(productMedia.id, existing.id),
        eq(productMedia.scope, "TENANT"),
        eq(productMedia.organizationId, viewer.organizationId),
      );

  const [updated] = await db
    .update(productMedia)
    .set({
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.altText !== undefined ? { altText: input.altText } : {}),
      ...(input.provenance !== undefined
        ? { provenance: input.provenance }
        : {}),
      ...(input.license !== undefined ? { license: input.license } : {}),
      ...(resetToPending
        ? {
            reviewStatus: "PENDING" as const,
            reviewNote: null,
            reviewedByUserId: null,
            reviewedAt: null,
          }
        : {}),
      updatedAt: new Date(),
    })
    .where(updateCondition)
    .returning();

  if (!updated) {
    throw new CatalogError(
      "FORBIDDEN",
      "Mídia global do catálogo não pode ser alterada por um tenant sem permissão.",
      403,
    );
  }

  const [storageObj] = updated.storageObjectId
    ? await db
        .select({
          sizeBytes: privateStorageObjects.sizeBytes,
          retainUntil: privateStorageObjects.retainUntil,
        })
        .from(privateStorageObjects)
        .where(eq(privateStorageObjects.id, updated.storageObjectId))
        .limit(1)
    : [];

  await recordAuditEvent(db, {
    organizationId: viewer.organizationId,
    actorUserId: viewer.userId,
    action: "product_media.updated",
    entityType: PRODUCT_MEDIA_ENTITY_TYPE,
    entityId: updated.id,
    outcome: "SUCCESS",
    source: admin ? "ADMIN" : "API",
    correlationId: audit?.correlationId,
    ip: audit?.ip,
    metadata: {
      productId: validProductId,
      scope: updated.scope,
      reviewStatus: updated.reviewStatus,
      sortOrder: updated.sortOrder,
    },
  });

  return mapMediaRow({
    ...updated,
    sizeBytes: storageObj?.sizeBytes ?? null,
    retainUntil: storageObj?.retainUntil ?? null,
  });
}

async function purgeStorageObject(
  db: Pick<Database, "select" | "delete">,
  storageObjectId: string,
) {
  const [obj] = await db
    .select({
      id: privateStorageObjects.id,
      key: privateStorageObjects.key,
    })
    .from(privateStorageObjects)
    .where(eq(privateStorageObjects.id, storageObjectId))
    .limit(1);
  if (!obj) return;
  const deleted = await deleteStoredObjectKey(obj.key);
  if (!deleted) {
    throw new CatalogError(
      "STORAGE_DELETE_FAILED",
      "Falha ao remover o arquivo do storage privado.",
      500,
    );
  }
  await db
    .delete(privateStorageObjects)
    .where(eq(privateStorageObjects.id, obj.id));
}

export async function listProductMediaStorageIds(
  db: Pick<Database, "select">,
  productId: string,
): Promise<string[]> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const rows = await db
    .select({ storageObjectId: productMedia.storageObjectId })
    .from(productMedia)
    .where(eq(productMedia.productId, validProductId));
  return rows
    .map((row) => row.storageObjectId)
    .filter((id): id is string => typeof id === "string");
}

export async function purgeProductMediaStorageIds(
  db: Pick<Database, "select" | "delete">,
  storageObjectIds: readonly string[],
): Promise<void> {
  for (const storageObjectId of storageObjectIds) {
    await purgeStorageObject(db, storageObjectId);
  }
}

export async function deleteProductMedia(
  db: Database,
  viewer: Viewer,
  productId: string,
  mediaId: string,
  audit?: AuditContext,
): Promise<void> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const validMediaId = assertUuid(mediaId, "Identificador da mídia");

  const admin = isPlatformAdmin(viewer);
  if (!admin && !canManageSupplierCatalog(viewer)) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas fornecedores autorizados ou administradores podem remover mídia de produto.",
      403,
    );
  }

  const [existing] = await db
    .select()
    .from(productMedia)
    .where(
      and(
        eq(productMedia.id, validMediaId),
        eq(productMedia.productId, validProductId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Mídia não encontrada.", 404);
  }

  if (!admin) {
    if (existing.scope === "GLOBAL") {
      throw new CatalogError(
        "FORBIDDEN",
        "Mídia global do catálogo não pode ser removida por um tenant sem permissão.",
        403,
      );
    }
    if (existing.organizationId !== viewer.organizationId) {
      throw new CatalogError("MEDIA_NOT_FOUND", "Mídia não encontrada.", 404);
    }
  }

  const deleteCondition = admin
    ? eq(productMedia.id, existing.id)
    : and(
        eq(productMedia.id, existing.id),
        eq(productMedia.scope, "TENANT"),
        eq(productMedia.organizationId, viewer.organizationId),
      );

  await db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(productMedia)
      .where(deleteCondition)
      .returning({
        id: productMedia.id,
        scope: productMedia.scope,
        organizationId: productMedia.organizationId,
        storageObjectId: productMedia.storageObjectId,
      });

    if (!deleted) {
      throw new CatalogError(
        "FORBIDDEN",
        "Mídia global do catálogo não pode ser removida por um tenant sem permissão.",
        403,
      );
    }

    await recordAuditEvent(tx, {
      organizationId: viewer.organizationId,
      actorUserId: viewer.userId,
      action: "product_media.deleted",
      entityType: PRODUCT_MEDIA_ENTITY_TYPE,
      entityId: deleted.id,
      outcome: "SUCCESS",
      source: admin ? "ADMIN" : "API",
      correlationId: audit?.correlationId,
      ip: audit?.ip,
      metadata: {
        productId: validProductId,
        scope: deleted.scope,
        ownerOrganizationId: deleted.organizationId,
      },
    });

    if (deleted.storageObjectId) {
      await purgeStorageObject(tx, deleted.storageObjectId);
    }
  });
}

export async function moderateProductMedia(
  db: Database,
  admin: Viewer,
  mediaId: string,
  rawInput: ModerateProductMediaInput,
  audit?: AuditContext,
): Promise<ProductMediaRecord> {
  if (!isPlatformAdmin(admin)) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas moderadores autorizados podem moderar mídia de produto.",
      403,
    );
  }
  const validMediaId = assertUuid(mediaId, "Identificador da mídia");
  const input = moderateProductMediaSchema.parse(rawInput);

  const [existing] = await db
    .select()
    .from(productMedia)
    .where(eq(productMedia.id, validMediaId))
    .limit(1);

  if (!existing) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Mídia não encontrada.", 404);
  }

  if (existing.reviewStatus === "REMOVED" && input.reviewStatus !== "REMOVED") {
    throw new CatalogError(
      "MEDIA_REMOVED",
      "Mídia já removida permanentemente pela moderação não pode ser reativada.",
      409,
    );
  }

  const now = new Date();
  const nextScope = input.scope ?? existing.scope;
  const shouldPurgeStorage =
    input.reviewStatus === "REMOVED" && existing.storageObjectId !== null;

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(productMedia)
      .set({
        reviewStatus: input.reviewStatus,
        scope: nextScope,
        reviewNote: input.reviewNote?.trim() || null,
        reviewedByUserId: admin.userId,
        reviewedAt: now,
        ...(shouldPurgeStorage ? { storageObjectId: null } : {}),
        updatedAt: now,
      })
      .where(eq(productMedia.id, existing.id))
      .returning();

    await recordAuditEvent(tx, {
      organizationId: existing.organizationId,
      actorUserId: admin.userId,
      action: `product_media.moderated.${input.reviewStatus.toLowerCase()}`,
      entityType: PRODUCT_MEDIA_ENTITY_TYPE,
      entityId: row.id,
      outcome: "SUCCESS",
      source: "ADMIN",
      correlationId: audit?.correlationId,
      ip: audit?.ip,
      metadata: {
        productId: existing.productId,
        previousStatus: existing.reviewStatus,
        reviewStatus: row.reviewStatus,
        previousScope: existing.scope,
        scope: row.scope,
        hasReviewNote: Boolean(row.reviewNote),
      },
    });

    if (shouldPurgeStorage && existing.storageObjectId) {
      await purgeStorageObject(tx, existing.storageObjectId);
    }

    return row;
  });

  const [storageObj] = updated.storageObjectId
    ? await db
        .select({
          sizeBytes: privateStorageObjects.sizeBytes,
          retainUntil: privateStorageObjects.retainUntil,
        })
        .from(privateStorageObjects)
        .where(eq(privateStorageObjects.id, updated.storageObjectId))
        .limit(1)
    : [];

  return mapMediaRow({
    ...updated,
    sizeBytes: storageObj?.sizeBytes ?? null,
    retainUntil: storageObj?.retainUntil ?? null,
  });
}

export async function serveProductMediaFile(
  db: Database,
  viewer: Viewer,
  productId: string,
  mediaId: string,
  options?: { download?: boolean; now?: () => number },
): Promise<NextResponse> {
  const validProductId = assertUuid(productId, "Identificador do produto");
  const validMediaId = assertUuid(mediaId, "Identificador da mídia");

  const [media] = await db
    .select()
    .from(productMedia)
    .where(
      and(
        eq(productMedia.id, validMediaId),
        eq(productMedia.productId, validProductId),
      ),
    )
    .limit(1);

  if (!media || media.sourceType !== "UPLOAD" || !media.storageObjectId) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Arquivo indisponível.", 404);
  }

  const admin = isPlatformAdmin(viewer);
  const sameOrg = media.organizationId === viewer.organizationId;
  const isApprovedGlobal =
    media.scope === "GLOBAL" && media.reviewStatus === "APPROVED";

  const authorized =
    admin ||
    (media.reviewStatus !== "REMOVED" && (sameOrg || isApprovedGlobal));

  if (!authorized) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Arquivo indisponível.", 404);
  }

  const [stored] = await db
    .select()
    .from(privateStorageObjects)
    .where(
      and(
        eq(privateStorageObjects.id, media.storageObjectId),
        eq(privateStorageObjects.organizationId, media.organizationId),
        eq(privateStorageObjects.entityType, PRODUCT_MEDIA_ENTITY_TYPE),
        eq(privateStorageObjects.entityId, validProductId),
      ),
    )
    .limit(1);

  const now = options?.now ?? Date.now;
  if (
    !stored ||
    stored.scanStatus !== "CLEAN" ||
    stored.retainUntil.getTime() <= now()
  ) {
    throw new CatalogError("MEDIA_NOT_FOUND", "Arquivo indisponível.", 404);
  }

  const bytes = await readStoredObjectKey(stored.key);
  const mime = PRODUCT_MEDIA_MIMES.includes(stored.mime as ProductMediaMime)
    ? (stored.mime as ProductMediaMime)
    : "application/pdf";
  const ext = mimeExtensions[mime];
  const disposition =
    options?.download || mime === "application/pdf" ? "attachment" : "inline";

  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `${disposition}; filename="produto-midia.${ext}"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": mime,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
