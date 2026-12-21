import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
} from "drizzle-orm";
import { getDb } from "@/db";
import {
  lgpdRequests,
  memberships,
  organizations,
  privateStorageObjects,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import { deleteStoredObjectKey, StorageError } from "@/modules/storage";
import {
  anonymizeOrganizationInTx,
  anonymizeUserInTx,
  type InvalidatedStorageObject,
} from "./anonymize";
import {
  buildOrganizationExportPayload,
  buildUserExportPayload,
  canAccessLgpdRequest,
  createLgpdExportStorage,
  LGPD_EXPORT_ENTITY_TYPE,
} from "./export";
import { computeLgpdDueAt, computeLgpdExportRetainUntil } from "./policy";
import {
  type CreateLgpdRequestInput,
  type UpdateLgpdRequestInput,
  uuidSchema,
} from "./validation";

export type LgpdAuditContext = {
  correlationId?: string | null;
  ip?: string | null;
};

export type LgpdRequestSummary = {
  id: string;
  organizationId: string;
  requesterUserId: string;
  subjectUserId: string | null;
  type: (typeof lgpdRequests.$inferSelect)["type"];
  scope: (typeof lgpdRequests.$inferSelect)["scope"];
  status: (typeof lgpdRequests.$inferSelect)["status"];
  reason: string | null;
  resolutionNote: string | null;
  dueAt: string;
  exportAvailable: boolean;
  exportDownloadUrl: string | null;
  exportExpiresAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function toSummary(
  row: typeof lgpdRequests.$inferSelect,
  now: Date = new Date(),
): LgpdRequestSummary {
  const exportAvailable = Boolean(
    row.exportObjectId &&
    row.exportExpiresAt &&
    row.exportExpiresAt.getTime() > now.getTime(),
  );
  return {
    id: row.id,
    organizationId: row.organizationId,
    requesterUserId: row.requesterUserId,
    subjectUserId: row.subjectUserId,
    type: row.type,
    scope: row.scope,
    status: row.status,
    reason: row.reason,
    resolutionNote: row.resolutionNote,
    dueAt: row.dueAt.toISOString(),
    exportAvailable,
    exportDownloadUrl: exportAvailable
      ? `/api/lgpd/requests/${row.id}/export`
      : null,
    exportExpiresAt: row.exportExpiresAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assertValidUuid(id: string) {
  if (!uuidSchema.safeParse(id).success) {
    throw new AuthError(404, "Solicitação LGPD não encontrada.");
  }
}

export async function createLgpdRequest(
  viewer: Viewer,
  input: CreateLgpdRequestInput,
  context: LgpdAuditContext = {},
): Promise<LgpdRequestSummary> {
  if (
    input.scope === "ORGANIZATION" &&
    !hasPermission(viewer.role, "company:write")
  ) {
    await recordAuditEvent(getDb(), {
      organizationId: viewer.organizationId,
      actorUserId: viewer.userId,
      action: "lgpd.request.denied",
      entityType: "lgpd_request",
      outcome: "DENIED",
      source: "API",
      correlationId: context.correlationId,
      ip: context.ip,
      metadata: {
        requestType: input.type,
        scope: input.scope,
        reason: "insufficient_role",
      },
    });
    throw new AuthError(
      403,
      "Apenas proprietários ou administradores da empresa podem abrir solicitações LGPD no escopo da organização.",
    );
  }

  const db = getDb();
  const now = new Date();
  const dueAt = computeLgpdDueAt(now);

  const [created] = await db
    .insert(lgpdRequests)
    .values({
      organizationId: viewer.organizationId,
      requesterUserId: viewer.userId,
      subjectUserId: input.scope === "USER" ? viewer.userId : null,
      type: input.type,
      scope: input.scope,
      status: "OPEN",
      reason: input.reason ?? null,
      dueAt,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  await recordAuditEvent(db, {
    organizationId: viewer.organizationId,
    actorUserId: viewer.userId,
    action: "lgpd.request.created",
    entityType: "lgpd_request",
    entityId: created.id,
    outcome: "SUCCESS",
    source: "API",
    correlationId: context.correlationId,
    ip: context.ip,
    metadata: {
      requestType: created.type,
      scope: created.scope,
      status: created.status,
      dueAt: created.dueAt.toISOString(),
    },
  });

  if (input.type === "EXPORT") {
    return generateExportForRequest(viewer, created, context);
  }

  return toSummary(created, now);
}

async function deleteStorageObjectsReliably(
  objects: readonly InvalidatedStorageObject[],
): Promise<number> {
  if (objects.length === 0) return 0;
  const deletedIds: string[] = [];
  for (const obj of objects) {
    if (await deleteStoredObjectKey(obj.key)) {
      deletedIds.push(obj.id);
    }
  }
  if (deletedIds.length > 0) {
    await getDb()
      .delete(privateStorageObjects)
      .where(inArray(privateStorageObjects.id, deletedIds));
  }
  return deletedIds.length;
}

async function generateExportForRequest(
  viewer: Viewer,
  requestRow: typeof lgpdRequests.$inferSelect,
  context: LgpdAuditContext = {},
): Promise<LgpdRequestSummary> {
  const db = getDb();
  const exportStartedAt = new Date();
  const retainUntil = computeLgpdExportRetainUntil(exportStartedAt);

  const payload =
    requestRow.scope === "ORGANIZATION"
      ? await buildOrganizationExportPayload(
          db,
          viewer,
          requestRow.id,
          exportStartedAt,
        )
      : await buildUserExportPayload(
          db,
          viewer,
          requestRow.id,
          exportStartedAt,
        );

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
  const file = new File([jsonBytes], `lgpd-export-${requestRow.id}.json`, {
    type: "application/json",
  });

  const storage = createLgpdExportStorage();
  const stored = await storage.upload(
    { type: LGPD_EXPORT_ENTITY_TYPE, id: requestRow.id },
    file,
    retainUntil,
  );

  const finishedAt = new Date();
  const { updated, concurrentObject } = await db.transaction(async (tx) => {
    const [orgRow] = await tx
      .select({ anonymizedAt: organizations.anonymizedAt })
      .from(organizations)
      .where(eq(organizations.id, requestRow.organizationId));

    let concurrentAnonymization = Boolean(orgRow?.anonymizedAt);

    if (!concurrentAnonymization && requestRow.scope === "USER") {
      const [userRow] = await tx
        .select({ anonymizedAt: users.anonymizedAt })
        .from(users)
        .where(
          eq(users.id, requestRow.subjectUserId ?? requestRow.requesterUserId),
        );
      concurrentAnonymization = Boolean(userRow?.anonymizedAt);
    } else if (
      !concurrentAnonymization &&
      requestRow.scope === "ORGANIZATION"
    ) {
      const [recentlyAnonymizedMember] = await tx
        .select({ userId: users.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.organizationId, requestRow.organizationId),
            isNotNull(users.anonymizedAt),
            gte(users.anonymizedAt, exportStartedAt),
          ),
        )
        .limit(1);
      concurrentAnonymization = Boolean(recentlyAnonymizedMember);
    }

    if (concurrentAnonymization) {
      await tx
        .update(lgpdRequests)
        .set({
          status: "REJECTED",
          exportObjectId: null,
          exportExpiresAt: finishedAt,
          handledByUserId: viewer.userId,
          completedAt: finishedAt,
          resolutionNote:
            "Exportação descartada porque uma anonimização LGPD foi concluída durante a geração.",
          updatedAt: finishedAt,
        })
        .where(eq(lgpdRequests.id, requestRow.id));

      const [expiredObj] = await tx
        .update(privateStorageObjects)
        .set({ retainUntil: finishedAt })
        .where(eq(privateStorageObjects.id, stored.id))
        .returning({
          id: privateStorageObjects.id,
          key: privateStorageObjects.key,
        });

      return { updated: null, concurrentObject: expiredObj ?? null };
    }

    const [saved] = await tx
      .update(lgpdRequests)
      .set({
        status: "COMPLETED",
        exportObjectId: stored.id,
        exportExpiresAt: stored.retainUntil,
        handledByUserId: viewer.userId,
        completedAt: finishedAt,
        resolutionNote: `Exportação gerada em storage privado (${stored.sizeBytes} bytes), disponível até ${stored.retainUntil.toISOString().slice(0, 10)}.`,
        updatedAt: finishedAt,
      })
      .where(eq(lgpdRequests.id, requestRow.id))
      .returning();

    return { updated: saved, concurrentObject: null };
  });

  if (!updated) {
    if (concurrentObject) {
      await deleteStorageObjectsReliably([concurrentObject]);
    }
    throw new AuthError(
      409,
      "A exportação foi cancelada porque uma anonimização LGPD foi concluída durante a geração.",
    );
  }

  await recordAuditEvent(db, {
    organizationId: viewer.organizationId,
    actorUserId: viewer.userId,
    action: "lgpd.export.generated",
    entityType: "lgpd_request",
    entityId: updated.id,
    outcome: "SUCCESS",
    source: "API",
    correlationId: context.correlationId,
    ip: context.ip,
    metadata: {
      scope: updated.scope,
      exportObjectId: stored.id,
      sizeBytes: stored.sizeBytes,
      retainUntil: stored.retainUntil.toISOString(),
    },
  });

  return toSummary(updated, finishedAt);
}

export async function listLgpdRequests(
  viewer: Viewer,
): Promise<LgpdRequestSummary[]> {
  const isManager = hasPermission(viewer.role, "company:write");
  const rows = await getDb()
    .select()
    .from(lgpdRequests)
    .where(
      isManager
        ? eq(lgpdRequests.organizationId, viewer.organizationId)
        : and(
            eq(lgpdRequests.organizationId, viewer.organizationId),
            eq(lgpdRequests.requesterUserId, viewer.userId),
            eq(lgpdRequests.scope, "USER"),
          ),
    )
    .orderBy(desc(lgpdRequests.createdAt))
    .limit(100);
  const now = new Date();
  return rows.map((row) => toSummary(row, now));
}

export async function getLgpdRequest(
  viewer: Viewer,
  requestId: string,
): Promise<LgpdRequestSummary> {
  assertValidUuid(requestId);
  const [row] = await getDb()
    .select()
    .from(lgpdRequests)
    .where(
      and(
        eq(lgpdRequests.id, requestId),
        eq(lgpdRequests.organizationId, viewer.organizationId),
      ),
    );
  if (!row || !canAccessLgpdRequest(viewer, row)) {
    throw new AuthError(404, "Solicitação LGPD não encontrada.");
  }
  return toSummary(row);
}

export async function downloadLgpdExport(
  viewer: Viewer,
  requestId: string,
  context: LgpdAuditContext = {},
): Promise<Response> {
  assertValidUuid(requestId);
  const db = getDb();
  const [row] = await db
    .select()
    .from(lgpdRequests)
    .where(
      and(
        eq(lgpdRequests.id, requestId),
        eq(lgpdRequests.organizationId, viewer.organizationId),
      ),
    );

  if (
    !row ||
    !canAccessLgpdRequest(viewer, row) ||
    !row.exportObjectId ||
    row.type !== "EXPORT"
  ) {
    await recordAuditEvent(db, {
      organizationId: viewer.organizationId,
      actorUserId: viewer.userId,
      action: "lgpd.export.denied",
      entityType: "lgpd_request",
      entityId: requestId,
      outcome: "DENIED",
      source: "API",
      correlationId: context.correlationId,
      ip: context.ip,
      metadata: { reason: "not_found_or_unauthorized" },
    });
    throw new AuthError(404, "Exportação LGPD indisponível.");
  }

  const now = new Date();
  if (row.exportExpiresAt && row.exportExpiresAt.getTime() <= now.getTime()) {
    const expiredObjs = await db
      .select({
        id: privateStorageObjects.id,
        key: privateStorageObjects.key,
      })
      .from(privateStorageObjects)
      .where(
        and(
          eq(privateStorageObjects.id, row.exportObjectId),
          eq(privateStorageObjects.organizationId, row.organizationId),
          eq(privateStorageObjects.entityType, LGPD_EXPORT_ENTITY_TYPE),
        ),
      );
    await db
      .update(lgpdRequests)
      .set({ exportObjectId: null, updatedAt: now })
      .where(eq(lgpdRequests.id, row.id));
    await deleteStorageObjectsReliably(expiredObjs);
    throw new AuthError(404, "Exportação LGPD indisponível ou expirada.");
  }

  const storage = createLgpdExportStorage();
  let response: Response;
  try {
    response = await storage.download(
      { type: LGPD_EXPORT_ENTITY_TYPE, id: row.id },
      row.exportObjectId,
    );
  } catch (error) {
    if (error instanceof StorageError && error.status === 404) {
      throw new AuthError(404, "Exportação LGPD indisponível ou expirada.");
    }
    throw error;
  }

  await recordAuditEvent(db, {
    organizationId: viewer.organizationId,
    actorUserId: viewer.userId,
    action: "lgpd.export.downloaded",
    entityType: "lgpd_request",
    entityId: row.id,
    outcome: "SUCCESS",
    source: "API",
    correlationId: context.correlationId,
    ip: context.ip,
    metadata: {
      scope: row.scope,
      exportObjectId: row.exportObjectId,
    },
  });

  return response;
}

export async function executeLgpdAnonymization(
  viewer: Viewer,
  requestId: string,
  context: LgpdAuditContext = {},
): Promise<LgpdRequestSummary> {
  assertValidUuid(requestId);
  const db = getDb();

  const [row] = await db
    .select()
    .from(lgpdRequests)
    .where(
      viewer.isPlatformAdmin
        ? eq(lgpdRequests.id, requestId)
        : and(
            eq(lgpdRequests.id, requestId),
            eq(lgpdRequests.organizationId, viewer.organizationId),
          ),
    );

  if (!row) {
    throw new AuthError(404, "Solicitação LGPD não encontrada.");
  }
  if (!viewer.isPlatformAdmin && !canAccessLgpdRequest(viewer, row)) {
    throw new AuthError(404, "Solicitação LGPD não encontrada.");
  }
  if (row.type !== "ANONYMIZATION") {
    throw new AuthError(
      400,
      "Apenas solicitações do tipo ANONYMIZATION podem ser anonimizadas.",
    );
  }
  if (row.status === "COMPLETED" || row.status === "REJECTED") {
    throw new AuthError(409, "Esta solicitação LGPD já foi encerrada.");
  }

  const now = new Date();
  const { saved: updated, invalidatedObjects } = await db.transaction(
    async (tx) => {
      const outcome =
        row.scope === "ORGANIZATION"
          ? await anonymizeOrganizationInTx(tx, row.organizationId, now)
          : await anonymizeUserInTx(
              tx,
              row.subjectUserId ?? row.requesterUserId,
              row.organizationId,
              now,
            );

      const [saved] = await tx
        .update(lgpdRequests)
        .set({
          status: "COMPLETED",
          handledByUserId: viewer.userId,
          completedAt: now,
          resolutionNote: outcome.resolutionNote,
          updatedAt: now,
        })
        .where(eq(lgpdRequests.id, row.id))
        .returning();

      await recordAuditEvent(tx, {
        organizationId: row.organizationId,
        actorUserId: viewer.userId,
        action: "lgpd.anonymization.completed",
        entityType: "lgpd_request",
        entityId: row.id,
        outcome: "SUCCESS",
        source: viewer.isPlatformAdmin ? "ADMIN" : "API",
        correlationId: context.correlationId,
        ip: context.ip,
        metadata: {
          scope: outcome.scope,
          preservedOrderCount: outcome.preservedOrderCount,
          fiscalRetainUntil: outcome.fiscalRetainUntil?.toISOString() ?? null,
          ...(outcome.scope === "ORGANIZATION"
            ? { fiscalIdentityPreserved: outcome.fiscalIdentityPreserved }
            : {}),
        },
      });

      return { saved, invalidatedObjects: outcome.invalidatedObjects };
    },
  );

  await deleteStorageObjectsReliably(invalidatedObjects);

  return toSummary(updated, now);
}

export async function purgeExpiredLgpdExports(
  now: Date = new Date(),
): Promise<number> {
  const db = getDb();
  const expired = await db
    .select({
      id: privateStorageObjects.id,
      key: privateStorageObjects.key,
      entityId: privateStorageObjects.entityId,
    })
    .from(privateStorageObjects)
    .where(
      and(
        eq(privateStorageObjects.entityType, LGPD_EXPORT_ENTITY_TYPE),
        lte(privateStorageObjects.retainUntil, now),
      ),
    );
  if (expired.length === 0) return 0;

  await db
    .update(lgpdRequests)
    .set({ exportObjectId: null, updatedAt: now })
    .where(
      inArray(
        lgpdRequests.id,
        expired.map((e) => e.entityId),
      ),
    );

  return deleteStorageObjectsReliably(expired);
}

export type AdminLgpdRequestRow = LgpdRequestSummary & {
  organizationName: string;
  requesterName: string;
  overdue: boolean;
};

export async function listAllLgpdRequests(
  adminViewer: Viewer,
  options?: {
    status?: (typeof lgpdRequests.$inferSelect)["status"];
  },
): Promise<AdminLgpdRequestRow[]> {
  if (!adminViewer.isPlatformAdmin) {
    throw new AuthError(403, "Acesso restrito à administração da plataforma.");
  }
  const openPriority = sql<number>`case when ${lgpdRequests.status} in ('OPEN', 'IN_PROGRESS') then 0 else 1 end`;
  const rows = await getDb()
    .select({
      request: lgpdRequests,
      organizationLegalName: organizations.legalName,
      organizationTradeName: organizations.tradeName,
      requesterName: users.name,
    })
    .from(lgpdRequests)
    .innerJoin(organizations, eq(organizations.id, lgpdRequests.organizationId))
    .innerJoin(users, eq(users.id, lgpdRequests.requesterUserId))
    .where(
      options?.status ? eq(lgpdRequests.status, options.status) : undefined,
    )
    .orderBy(
      asc(openPriority),
      asc(lgpdRequests.dueAt),
      desc(lgpdRequests.createdAt),
    )
    .limit(200);

  const now = new Date();
  return rows.map((row) => {
    const summary = toSummary(row.request, now);
    const open = summary.status === "OPEN" || summary.status === "IN_PROGRESS";
    return {
      ...summary,
      organizationName: row.organizationTradeName || row.organizationLegalName,
      requesterName: row.requesterName,
      overdue: open && row.request.dueAt.getTime() < now.getTime(),
    };
  });
}

export async function updateLgpdRequestStatus(
  adminViewer: Viewer,
  requestId: string,
  input: UpdateLgpdRequestInput,
  context: LgpdAuditContext = {},
): Promise<LgpdRequestSummary> {
  if (!adminViewer.isPlatformAdmin) {
    throw new AuthError(403, "Acesso restrito à administração da plataforma.");
  }
  assertValidUuid(requestId);
  const db = getDb();

  const [existing] = await db
    .select()
    .from(lgpdRequests)
    .where(eq(lgpdRequests.id, requestId));
  if (!existing) {
    throw new AuthError(404, "Solicitação LGPD não encontrada.");
  }
  if (existing.status === "COMPLETED" || existing.status === "REJECTED") {
    throw new AuthError(409, "Esta solicitação LGPD já foi encerrada.");
  }
  if (existing.type === "ANONYMIZATION" && input.status === "COMPLETED") {
    throw new AuthError(
      409,
      "Solicitações de anonimização só podem ser concluídas executando a anonimização explícita.",
    );
  }

  const now = new Date();
  const isTerminal =
    input.status === "COMPLETED" || input.status === "REJECTED";

  const [updated] = await db
    .update(lgpdRequests)
    .set({
      status: input.status,
      resolutionNote: input.resolutionNote,
      handledByUserId: adminViewer.userId,
      completedAt: isTerminal ? now : null,
      updatedAt: now,
    })
    .where(eq(lgpdRequests.id, existing.id))
    .returning();

  await recordAuditEvent(db, {
    organizationId: existing.organizationId,
    actorUserId: adminViewer.userId,
    action: "lgpd.request.updated",
    entityType: "lgpd_request",
    entityId: existing.id,
    outcome: "SUCCESS",
    source: "ADMIN",
    correlationId: context.correlationId,
    ip: context.ip,
    metadata: {
      previousStatus: existing.status,
      nextStatus: updated.status,
      scope: existing.scope,
      requestType: existing.type,
    },
  });

  return toSummary(updated, now);
}
