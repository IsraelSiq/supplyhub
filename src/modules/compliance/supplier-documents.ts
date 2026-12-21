import "server-only";

import { randomUUID } from "node:crypto";
import { and, desc, eq, exists, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  memberships,
  organizationDocuments as documents,
  organizations,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import { withTenant } from "@/modules/auth-orgs/tenant";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import { createScopedPrivateStorage, StorageError } from "@/modules/storage";
import { defaultMaxBytes } from "@/modules/storage/service";
import { DOCUMENT_TYPES } from "./restriction";

export const SUPPLIER_DOCUMENT_ENTITY = "supplier_compliance_document";
export const supplierDocumentId = z.uuid();
const uploadSchema = z.object({
  type: z.enum(DOCUMENT_TYPES),
  validUntil: z.iso.date(),
  replacesDocumentId: supplierDocumentId
    .transform((id) => id.toLowerCase())
    .nullable(),
});
export const reviewSupplierDocumentSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED"]),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

const summary = {
  id: documents.id,
  organizationId: documents.organizationId,
  type: documents.type,
  status: documents.status,
  validUntil: documents.validUntil,
  verifiedAt: documents.verifiedAt,
  reviewReason: documents.reviewReason,
  replacesDocumentId: documents.replacesDocumentId,
  supersededAt: documents.supersededAt,
  retainUntil: documents.retainUntil,
  createdAt: documents.createdAt,
};
type Summary = Pick<typeof documents.$inferSelect, keyof typeof summary>;

function summarize<T extends Summary>(row: T, now = new Date()) {
  return {
    ...row,
    expired:
      row.validUntil !== null &&
      row.validUntil < now.toISOString().slice(0, 10),
  };
}

function requireSupplierManager(viewer: Viewer) {
  if (!viewer.isSupplier || !hasPermission(viewer.role, "company:write")) {
    throw new AuthError(403, "Acesso restrito à gestão do fornecedor.");
  }
}

function requireAdmin(viewer: Viewer) {
  if (!viewer.isPlatformAdmin) {
    throw new AuthError(403, "Acesso restrito à administração da plataforma.");
  }
}

function notFound() {
  return new AuthError(404, "Documento não encontrado.");
}

function storageFor(organizationId: string, id: string, upload: boolean) {
  const entity = { type: SUPPLIER_DOCUMENT_ENTITY, id };
  return {
    entity,
    storage: createScopedPrivateStorage(
      async (target, operation) =>
        target.id === id &&
        target.type === entity.type &&
        (upload ? operation !== "download" : operation === "download")
          ? organizationId
          : null,
      upload ? async () => "CLEAN" : undefined,
      { maxBytes: defaultMaxBytes },
    ),
  };
}

export async function listSupplierDocuments(viewer: Viewer) {
  requireSupplierManager(viewer);
  return withTenant(viewer, "company:write", async (tx) => {
    const rows = await tx
      .select(summary)
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, viewer.organizationId),
          isNotNull(documents.retainUntil),
        ),
      )
      .orderBy(desc(documents.createdAt), documents.id);
    return rows.map((row) => summarize(row));
  });
}

export async function listSupplierDocumentsForReview(
  viewer: Viewer,
  organizationId: string,
) {
  requireAdmin(viewer);
  const rows = await getDb()
    .select({ ...summary, verifiedByUserId: documents.verifiedByUserId })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(
      and(
        eq(documents.organizationId, organizationId),
        eq(organizations.isSupplier, true),
        isNull(organizations.anonymizedAt),
        isNotNull(documents.retainUntil),
      ),
    )
    .orderBy(desc(documents.createdAt), documents.id);
  return rows.map((row) => summarize(row));
}

async function readUpload(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    throw new AuthError(415, "Envie o documento em multipart/form-data.");
  }
  const limit = defaultMaxBytes + 64 * 1024;
  const tooLarge = () => new AuthError(413, "Arquivo muito grande.");
  if (Number(request.headers.get("content-length")) > limit) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new AuthError(400, "Dados do documento inválidos.");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(new Uint8Array(value));
  }
  let form: FormData;
  try {
    form = await new Response(new Blob(chunks), {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    throw new AuthError(400, "Dados do documento inválidos.");
  }
  const input = uploadSchema.safeParse({
    type: form.get("type"),
    validUntil: form.get("validUntil"),
    replacesDocumentId: form.get("replacesDocumentId") || null,
  });
  const file = form.get("file");
  if (!input.success || !(file instanceof File)) {
    throw new AuthError(400, "Informe tipo, validade e arquivo do documento.");
  }
  return { input: input.data, file };
}

export async function uploadSupplierDocument(viewer: Viewer, request: Request) {
  requireSupplierManager(viewer);
  const { input, file } = await readUpload(request);
  const now = new Date();
  if (input.validUntil < now.toISOString().slice(0, 10)) {
    throw new AuthError(422, "A validade do documento não pode estar vencida.");
  }
  const retainUntil = new Date(`${input.validUntil}T00:00:00.000Z`);
  retainUntil.setUTCDate(retainUntil.getUTCDate() + 366);
  const id = randomUUID();
  const { storage, entity } = storageFor(viewer.organizationId, id, true);
  const object = await storage
    .upload(entity, file, retainUntil)
    .catch((error: unknown) => {
      if (error instanceof StorageError)
        throw new AuthError(error.status, error.message);
      throw error;
    });

  try {
    return await getDb().transaction(async (tx) => {
      const [authorized] = await tx
        .select({ role: memberships.role, status: organizations.status })
        .from(organizations)
        .innerJoin(
          memberships,
          eq(memberships.organizationId, organizations.id),
        )
        .where(
          and(
            eq(organizations.id, viewer.organizationId),
            eq(memberships.userId, viewer.userId),
            eq(organizations.isSupplier, true),
            isNull(organizations.anonymizedAt),
          ),
        )
        .for("update");
      if (
        !authorized ||
        authorized.status === "SUSPENDED" ||
        !hasPermission(authorized.role, "company:write")
      ) {
        throw new AuthError(403, "Acesso restrito à gestão do fornecedor.");
      }
      const [current] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, viewer.organizationId),
            eq(documents.type, input.type),
            isNotNull(documents.retainUntil),
            isNull(documents.supersededAt),
          ),
        );
      if ((current?.id ?? null) !== input.replacesDocumentId) {
        throw new AuthError(
          409,
          "Atualize a lista e selecione a versão atual para substituição.",
        );
      }
      if (current) {
        await tx
          .update(documents)
          .set({ supersededAt: now, updatedAt: now })
          .where(eq(documents.id, current.id));
      }
      const [row] = await tx
        .insert(documents)
        .values({
          id,
          organizationId: viewer.organizationId,
          ...input,
          storageObjectId: object.id,
          retainUntil,
        })
        .returning(summary);
      await recordAuditEvent(tx, {
        organizationId: viewer.organizationId,
        actorUserId: viewer.userId,
        action: current
          ? "supplier_document.replaced"
          : "supplier_document.uploaded",
        entityType: SUPPLIER_DOCUMENT_ENTITY,
        entityId: id,
        outcome: "SUCCESS",
        source: "API",
        metadata: {
          documentType: input.type,
          replacesDocumentId: input.replacesDocumentId,
        },
      });
      return summarize(row, now);
    });
  } catch (error) {
    try {
      await storage.delete(entity, object.id);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Storage upload cleanup failed.",
      );
    }
    throw error;
  }
}

export async function reviewSupplierDocument(
  viewer: Viewer,
  id: string,
  input: z.infer<typeof reviewSupplierDocumentSchema>,
) {
  requireAdmin(viewer);
  return getDb().transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx
      .update(documents)
      .set({
        status: input.status,
        reviewReason: input.reason,
        verifiedByUserId: viewer.userId,
        verifiedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(documents.id, id),
          eq(documents.status, "PENDING"),
          isNull(documents.supersededAt),
          isNotNull(documents.storageObjectId),
          gt(documents.retainUntil, now),
          exists(
            tx
              .select({ id: organizations.id })
              .from(organizations)
              .where(
                and(
                  eq(organizations.id, documents.organizationId),
                  eq(organizations.isSupplier, true),
                  isNull(organizations.anonymizedAt),
                ),
              ),
          ),
        ),
      )
      .returning({ ...summary, verifiedByUserId: documents.verifiedByUserId });
    if (!row) throw notFound();
    if (input.status === "APPROVED" && summarize(row, now).expired) {
      throw new AuthError(409, "Não é possível aprovar um documento vencido.");
    }
    await recordAuditEvent(tx, {
      organizationId: row.organizationId,
      actorUserId: viewer.userId,
      action: "supplier_document.reviewed",
      entityType: SUPPLIER_DOCUMENT_ENTITY,
      entityId: id,
      outcome: "SUCCESS",
      source: "ADMIN",
      metadata: { documentType: row.type, status: row.status },
    });
    return summarize(row, now);
  });
}

export async function downloadSupplierDocument(
  viewer: Viewer,
  id: string,
  forReview = false,
) {
  if (forReview) {
    requireAdmin(viewer);
  } else {
    requireSupplierManager(viewer);
    const [allowed] = await withTenant(viewer, "company:write", (tx) =>
      tx
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.id, id), isNotNull(documents.retainUntil))),
    );
    if (!allowed) throw notFound();
  }
  const [row] = await getDb()
    .select({
      organizationId: documents.organizationId,
      storageObjectId: documents.storageObjectId,
    })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(
      and(
        eq(documents.id, id),
        eq(organizations.isSupplier, true),
        isNull(organizations.anonymizedAt),
        isNotNull(documents.retainUntil),
        forReview
          ? undefined
          : eq(documents.organizationId, viewer.organizationId),
      ),
    );
  if (!row?.storageObjectId) throw notFound();
  const { entity, storage } = storageFor(row.organizationId, id, false);
  try {
    return await storage.download(entity, row.storageObjectId);
  } catch (error) {
    if (error instanceof StorageError) throw notFound();
    throw error;
  }
}
