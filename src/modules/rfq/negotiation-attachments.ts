import { spawn } from "node:child_process";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  privateStorageObjects,
  rfqNegotiationAttachments,
  rfqNegotiationEvents,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { Transaction } from "@/modules/auth-orgs/session";
import { createScopedPrivateStorage } from "@/modules/storage";
import {
  createStorageMetadata,
  storageMetadata,
} from "@/modules/storage/metadata";
import { defaultMaxBytes, type Scanner } from "@/modules/storage/service";
import { notFound } from "./access";
import {
  negotiationScope,
  notifyNegotiation,
  type NegotiationAccess,
} from "./negotiation";

const attachmentType = "rfq_negotiation";
const retentionMs = 5 * 365 * 24 * 60 * 60 * 1000;

export const scanAttachment: Scanner = (bytes) => {
  if (process.env.RFQ_ATTACHMENT_CLAMAV !== "1")
    return Promise.resolve("PENDING");
  return new Promise((resolve) => {
    const scanner = spawn(
      "clamscan",
      ["--alert-encrypted-doc=yes", "--no-summary", "-"],
      {
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 20_000,
        killSignal: "SIGKILL",
      },
    );
    let inputFailed = false;
    scanner.stdin.on("error", () => {
      inputFailed = true;
    });
    scanner.on("error", () => resolve("PENDING"));
    scanner.on("close", (code) =>
      resolve(
        code === 1
          ? "REJECTED"
          : code === 0 && !inputFailed
            ? "CLEAN"
            : "PENDING",
      ),
    );
    scanner.stdin.end(bytes);
  });
};

async function requireTarget(
  tx: Transaction,
  inviteId: string,
  eventId: string | null,
) {
  if (!eventId) return;
  const [event] = await tx
    .select({ id: rfqNegotiationEvents.id })
    .from(rfqNegotiationEvents)
    .where(
      and(
        eq(rfqNegotiationEvents.id, eventId),
        eq(rfqNegotiationEvents.inviteId, inviteId),
        inArray(rfqNegotiationEvents.kind, ["MESSAGE", "PROPOSAL"]),
      ),
    );
  if (!event) notFound();
}

export async function authorizeAttachmentUpload(
  access: NegotiationAccess,
  eventId: string | null,
) {
  await getDb().transaction(async (tx) => {
    const scope = await negotiationScope(tx, access);
    if (!scope.canWrite)
      throw new AuthError(
        409,
        "Esta negociação não está aberta para alterações.",
      );
    await requireTarget(tx, access.inviteId, eventId);
  });
}

export async function uploadNegotiationAttachment(
  access: NegotiationAccess,
  eventId: string | null,
  file: File,
  correlationId: string,
) {
  const storage = createScopedPrivateStorage(
    async (entity, operation) =>
      entity.type === attachmentType &&
      entity.id === access.inviteId &&
      operation === "upload"
        ? access.identity.organizationId
        : null,
    scanAttachment,
    {
      maxBytes: defaultMaxBytes,
      metadata: {
        ...storageMetadata,
        insert: (object) =>
          getDb().transaction(async (tx) => {
            const scope = await negotiationScope(tx, access, true);
            await requireTarget(tx, access.inviteId, eventId);
            await createStorageMetadata(() => tx).insert(object);
            await tx.insert(rfqNegotiationAttachments).values({
              objectId: object.id,
              inviteId: access.inviteId,
              eventId,
            });
            await auditAttachment(
              access,
              "upload",
              "SUCCESS",
              correlationId,
              object.id,
              tx,
            );
            if (object.scanStatus === "CLEAN")
              await notifyNegotiation(
                tx,
                access,
                scope,
                object.id,
                correlationId,
              );
          }),
      },
    },
  );
  const { id, mime, scanStatus } = await storage.upload(
    { type: attachmentType, id: access.inviteId },
    file,
    new Date(Date.now() + retentionMs),
  );
  return { id, mime, scanStatus };
}

export async function authorizeAttachmentDownload(
  access: NegotiationAccess,
  id: string,
) {
  return getDb().transaction(async (tx) => {
    await negotiationScope(tx, access);
    const [attachment] = await tx
      .select({
        owner: privateStorageObjects.organizationId,
        scanStatus: privateStorageObjects.scanStatus,
        retainUntil: privateStorageObjects.retainUntil,
      })
      .from(rfqNegotiationAttachments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, rfqNegotiationAttachments.objectId),
      )
      .where(
        and(
          eq(rfqNegotiationAttachments.inviteId, access.inviteId),
          eq(rfqNegotiationAttachments.objectId, id),
          eq(privateStorageObjects.entityType, attachmentType),
          eq(privateStorageObjects.entityId, access.inviteId),
        ),
      );
    if (
      !attachment ||
      attachment.scanStatus !== "CLEAN" ||
      attachment.retainUntil <= new Date()
    )
      notFound();
    return attachment.owner;
  });
}

export function downloadNegotiationAttachment(
  access: NegotiationAccess,
  id: string,
) {
  const storage = createScopedPrivateStorage(async (entity, operation) =>
    entity.type === attachmentType &&
    entity.id === access.inviteId &&
    operation === "download"
      ? authorizeAttachmentDownload(access, id)
      : null,
  );
  return storage.download({ type: attachmentType, id: access.inviteId }, id);
}

export function auditAttachment(
  access: NegotiationAccess | undefined,
  operation: "upload" | "link" | "download",
  outcome: "SUCCESS" | "DENIED",
  correlationId: string,
  attachmentId?: string,
  db: Transaction | ReturnType<typeof getDb> = getDb(),
) {
  return recordAuditEvent(db, {
    organizationId: access?.identity.organizationId,
    actorUserId: access?.identity.userId,
    action: `rfq.attachment.${operation}`,
    entityType: "rfq_negotiation_attachment",
    entityId: attachmentId,
    source: "API",
    outcome,
    correlationId,
    metadata: access ? { inviteId: access.inviteId } : undefined,
  });
}
