import { spawn } from "node:child_process";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  privateStorageObjects,
  purchaseOrderAttachments,
  purchaseOrderEvents,
  purchaseOrderReceipts,
  purchaseOrders,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { notFound, workflowActor } from "@/modules/rfq/access";
import { createScopedPrivateStorage } from "@/modules/storage";
import {
  createStorageMetadata,
  storageMetadata,
} from "@/modules/storage/metadata";
import {
  defaultAllowedMimes,
  defaultMaxBytes,
  type Scanner,
} from "@/modules/storage/service";
import type { OrderAttachmentKind } from "./input";

export type OrderSide = "buyer" | "supplier";

export const ORDER_ATTACHMENT_ENTITY_TYPE = "purchase_order";
const retentionMs = 5 * 365 * 24 * 60 * 60 * 1000;

export const scanOrderAttachment: Scanner = (bytes) => {
  if (process.env.ORDER_ATTACHMENT_CLAMAV !== "1")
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

export async function requireOrderAccess(
  tx: Transaction,
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
  write: boolean,
  lock?: "share",
) {
  const actor = await workflowActor(tx, identity, side, write);
  const query = tx
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.id, orderId),
        eq(
          side === "buyer"
            ? purchaseOrders.buyerOrganizationId
            : purchaseOrders.supplierOrganizationId,
          actor.id,
        ),
      ),
    );
  const [order] = write
    ? await query.for("update")
    : lock
      ? await query.for(lock)
      : await query;
  if (!order) notFound();
  return { actor, order };
}

export async function assertCanUploadOrderAttachment(
  identity: TenantIdentity,
  orderId: string,
  side?: OrderSide,
) {
  await getDb().transaction(async (tx) => {
    if (side) {
      const { order } = await requireOrderAccess(
        tx,
        identity,
        side,
        orderId,
        false,
      );
      await workflowActor(tx, identity, side, true);
      if (order.status === "CANCELLED") {
        throw new AuthError(
          409,
          "Não é possível enviar anexos para pedidos cancelados.",
        );
      }
      return;
    }

    const [order] = await tx
      .select({
        id: purchaseOrders.id,
        status: purchaseOrders.status,
        buyerOrganizationId: purchaseOrders.buyerOrganizationId,
        supplierOrganizationId: purchaseOrders.supplierOrganizationId,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, orderId));

    const matchingSides: OrderSide[] = [];
    if (order?.buyerOrganizationId === identity.organizationId) {
      matchingSides.push("buyer");
    }
    if (order?.supplierOrganizationId === identity.organizationId) {
      matchingSides.push("supplier");
    }
    if (matchingSides.length === 0) {
      notFound();
    }

    let authorized = false;
    let lastError: unknown;
    for (const candidate of matchingSides) {
      try {
        await workflowActor(tx, identity, candidate, true);
        authorized = true;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!authorized) {
      throw (
        lastError ?? new AuthError(403, "Sem permissão para enviar anexos.")
      );
    }
    if (order.status === "CANCELLED") {
      throw new AuthError(
        409,
        "Não é possível enviar anexos para pedidos cancelados.",
      );
    }
  });
}

async function requireLinkedTargets(
  tx: Transaction,
  orderId: string,
  eventId?: string,
  receiptId?: string,
) {
  if (eventId) {
    const [event] = await tx
      .select({ id: purchaseOrderEvents.id })
      .from(purchaseOrderEvents)
      .where(
        and(
          eq(purchaseOrderEvents.id, eventId),
          eq(purchaseOrderEvents.purchaseOrderId, orderId),
        ),
      );
    if (!event) notFound();
  }
  if (receiptId) {
    const [receipt] = await tx
      .select({ id: purchaseOrderReceipts.id })
      .from(purchaseOrderReceipts)
      .where(
        and(
          eq(purchaseOrderReceipts.id, receiptId),
          eq(purchaseOrderReceipts.purchaseOrderId, orderId),
        ),
      );
    if (!receipt) notFound();
  }
}

export async function listOrderAttachments(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
) {
  return getDb().transaction(async (tx) => {
    await requireOrderAccess(tx, identity, side, orderId, false);
    const rows = await tx
      .select({
        id: purchaseOrderAttachments.objectId,
        purchaseOrderId: purchaseOrderAttachments.purchaseOrderId,
        kind: purchaseOrderAttachments.kind,
        label: purchaseOrderAttachments.label,
        eventId: purchaseOrderAttachments.eventId,
        receiptId: purchaseOrderAttachments.receiptId,
        uploadedByOrganizationId:
          purchaseOrderAttachments.uploadedByOrganizationId,
        uploadedByUserId: purchaseOrderAttachments.uploadedByUserId,
        createdAt: purchaseOrderAttachments.createdAt,
        mime: privateStorageObjects.mime,
        sizeBytes: privateStorageObjects.sizeBytes,
        scanStatus: privateStorageObjects.scanStatus,
        retainUntil: privateStorageObjects.retainUntil,
      })
      .from(purchaseOrderAttachments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, purchaseOrderAttachments.objectId),
      )
      .where(
        and(
          eq(purchaseOrderAttachments.purchaseOrderId, orderId),
          eq(privateStorageObjects.entityType, ORDER_ATTACHMENT_ENTITY_TYPE),
          eq(privateStorageObjects.entityId, orderId),
        ),
      )
      .orderBy(desc(purchaseOrderAttachments.createdAt));
    return rows;
  });
}

export async function authorizeOrderAttachmentUpload(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
  eventId?: string,
  receiptId?: string,
) {
  await getDb().transaction(async (tx) => {
    const { order } = await requireOrderAccess(
      tx,
      identity,
      side,
      orderId,
      true,
    );
    if (order.status === "CANCELLED") {
      throw new AuthError(
        409,
        "Não é possível anexar documentos a um pedido cancelado.",
      );
    }
    await requireLinkedTargets(tx, orderId, eventId, receiptId);
  });
}

export async function uploadOrderAttachment(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
  input: {
    kind: OrderAttachmentKind;
    label?: string;
    eventId?: string;
    receiptId?: string;
  },
  file: File,
  correlationId?: string,
  scanner: Scanner = scanOrderAttachment,
) {
  await authorizeOrderAttachmentUpload(
    identity,
    side,
    orderId,
    input.eventId,
    input.receiptId,
  );
  const storage = createScopedPrivateStorage(
    async (entity, operation) =>
      entity.type === ORDER_ATTACHMENT_ENTITY_TYPE &&
      entity.id === orderId &&
      operation === "upload"
        ? identity.organizationId
        : null,
    scanner,
    {
      allowedMimes: defaultAllowedMimes,
      maxBytes: defaultMaxBytes,
      metadata: {
        ...storageMetadata,
        insert: (object) =>
          getDb().transaction(async (tx) => {
            const { actor, order } = await requireOrderAccess(
              tx,
              identity,
              side,
              orderId,
              true,
            );
            if (order.status === "CANCELLED") {
              throw new AuthError(
                409,
                "Não é possível anexar documentos a um pedido cancelado.",
              );
            }
            await requireLinkedTargets(
              tx,
              orderId,
              input.eventId,
              input.receiptId,
            );
            await createStorageMetadata(() => tx).insert(object);
            await tx.insert(purchaseOrderAttachments).values({
              objectId: object.id,
              purchaseOrderId: orderId,
              uploadedByOrganizationId: actor.id,
              uploadedByUserId: identity.userId,
              kind: input.kind,
              label: input.label ?? null,
              eventId: input.eventId ?? null,
              receiptId: input.receiptId ?? null,
            });
            await recordAuditEvent(tx, {
              organizationId: actor.id,
              actorUserId: identity.userId,
              action: "order.attachment.upload",
              entityType: "purchase_order_attachment",
              entityId: object.id,
              outcome: "SUCCESS",
              source: "API",
              correlationId,
              metadata: {
                purchaseOrderId: orderId,
                kind: input.kind,
                mime: object.mime,
                sizeBytes: object.sizeBytes,
                scanStatus: object.scanStatus,
              },
            });
          }),
      },
    },
  );
  const { id, mime, sizeBytes, scanStatus } = await storage.upload(
    { type: ORDER_ATTACHMENT_ENTITY_TYPE, id: orderId },
    file,
    new Date(Date.now() + retentionMs),
  );
  return {
    id,
    purchaseOrderId: orderId,
    kind: input.kind,
    label: input.label ?? null,
    mime,
    sizeBytes,
    scanStatus,
  };
}

async function authorizeOrderAttachmentDownload(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
  attachmentId: string,
) {
  return getDb().transaction(async (tx) => {
    await requireOrderAccess(tx, identity, side, orderId, false);
    const [attachment] = await tx
      .select({
        owner: privateStorageObjects.organizationId,
        scanStatus: privateStorageObjects.scanStatus,
        retainUntil: privateStorageObjects.retainUntil,
      })
      .from(purchaseOrderAttachments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, purchaseOrderAttachments.objectId),
      )
      .where(
        and(
          eq(purchaseOrderAttachments.purchaseOrderId, orderId),
          eq(purchaseOrderAttachments.objectId, attachmentId),
          eq(privateStorageObjects.entityType, ORDER_ATTACHMENT_ENTITY_TYPE),
          eq(privateStorageObjects.entityId, orderId),
        ),
      );
    if (
      !attachment ||
      attachment.scanStatus !== "CLEAN" ||
      attachment.retainUntil <= new Date()
    ) {
      notFound();
    }
    return attachment.owner;
  });
}

export async function downloadOrderAttachment(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
  attachmentId: string,
  correlationId?: string,
) {
  const storage = createScopedPrivateStorage(async (entity, operation) =>
    entity.type === ORDER_ATTACHMENT_ENTITY_TYPE &&
    entity.id === orderId &&
    operation === "download"
      ? authorizeOrderAttachmentDownload(identity, side, orderId, attachmentId)
      : null,
  );
  try {
    const response = await storage.download(
      { type: ORDER_ATTACHMENT_ENTITY_TYPE, id: orderId },
      attachmentId,
    );
    await recordAuditEvent(getDb(), {
      organizationId: identity.organizationId,
      actorUserId: identity.userId,
      action: "order.attachment.download",
      entityType: "purchase_order_attachment",
      entityId: attachmentId,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: { purchaseOrderId: orderId, side },
    });
    return response;
  } catch (error) {
    await recordAuditEvent(getDb(), {
      organizationId: identity.organizationId,
      actorUserId: identity.userId,
      action: "order.attachment.download",
      entityType: "purchase_order_attachment",
      entityId: attachmentId,
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: { purchaseOrderId: orderId, side },
    });
    throw error;
  }
}
