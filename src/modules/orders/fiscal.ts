import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  memberships,
  privateStorageObjects,
  purchaseOrderAttachments,
  purchaseOrderFiscalDecisions,
  purchaseOrderFiscalDocuments,
  purchaseOrderItems,
  purchaseOrderReceiptItems,
  purchaseOrderReceipts,
  purchaseOrders,
  users,
  type FiscalFields,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { notFound } from "@/modules/rfq/access";
import { createScopedPrivateStorage } from "@/modules/storage";
import {
  createStorageMetadata,
  storageMetadata,
} from "@/modules/storage/metadata";
import {
  ORDER_ATTACHMENT_ENTITY_TYPE,
  requireOrderAccess,
  scanOrderAttachment,
  type OrderSide,
} from "./attachments";
import { compareFiscalSources } from "./fiscal-comparison";
import { MAX_NFE_BYTES, parseNfe } from "./nfe";

const entityType = "purchase_order_fiscal";
const retentionMs = 5 * 365 * 24 * 60 * 60 * 1000;

type Scope = { identity: TenantIdentity; side: OrderSide; orderId: string };

export const fiscalDecisionInput = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  decision: z.enum(["CONFIRMED", "DIVERGENT", "RESOLVED"]),
  reason: z.string().trim().min(3).max(2000),
});

export async function assertFiscalUpload({ identity, side, orderId }: Scope) {
  await getDb().transaction(async (tx) => {
    const { order } = await requireOrderAccess(
      tx,
      identity,
      side,
      orderId,
      true,
    );
    assertNotCancelled(order);
  });
}

function assertNotCancelled(order: { status: string }) {
  if (order.status === "CANCELLED") {
    throw new AuthError(
      409,
      "Pedido cancelado não pode receber alterações fiscais.",
    );
  }
}

async function insertDocument(
  tx: Transaction,
  { identity, side, orderId }: Scope,
  objectId: string,
  fields: FiscalFields,
  source: "NFE_XML" | "ATTACHMENT",
  correlationId: string,
) {
  const [document] = await tx
    .insert(purchaseOrderFiscalDocuments)
    .values({
      purchaseOrderId: orderId,
      objectId,
      reference: fields.reference,
      source,
      fields,
      uploadedByOrganizationId: identity.organizationId,
      uploadedByUserId: identity.userId,
    })
    .onConflictDoNothing()
    .returning({ id: purchaseOrderFiscalDocuments.id });
  if (!document) {
    throw new AuthError(409, "Documento fiscal ou referência já cadastrada.");
  }
  await recordAuditEvent(tx, {
    organizationId: identity.organizationId,
    actorUserId: identity.userId,
    action: "order.fiscal.document.add",
    entityType,
    entityId: document.id,
    outcome: "SUCCESS",
    source: "API",
    correlationId,
    metadata: { purchaseOrderId: orderId, fiscalSource: source, side },
  });
  return document;
}

export async function importNfe(
  scope: Scope,
  file: File,
  correlationId: string,
) {
  const { identity, side, orderId } = scope;
  let fields: FiscalFields | undefined;
  const storage = createScopedPrivateStorage(
    async (entity, operation) =>
      entity.type === entityType &&
      entity.id === orderId &&
      operation === "upload"
        ? identity.organizationId
        : null,
    async (bytes, mime) => {
      fields = parseNfe(bytes);
      return process.env.ORDER_ATTACHMENT_CLAMAV === "1"
        ? scanOrderAttachment(bytes, mime)
        : "CLEAN";
    },
    {
      allowedMimes: ["application/xml"],
      maxBytes: MAX_NFE_BYTES,
      metadata: {
        ...storageMetadata,
        insert: (object) =>
          getDb().transaction(async (tx) => {
            const { order } = await requireOrderAccess(
              tx,
              identity,
              side,
              orderId,
              true,
            );
            assertNotCancelled(order);
            if (!fields) throw new Error("Missing parsed NF-e.");
            await createStorageMetadata(() => tx).insert(object);
            await insertDocument(
              tx,
              scope,
              object.id,
              fields,
              "NFE_XML",
              correlationId,
            );
          }),
      },
    },
  );
  const { scanStatus } = await storage.upload(
    { type: entityType, id: orderId },
    file,
    new Date(Date.now() + retentionMs),
  );
  return { scanStatus };
}

export async function addAttachedFiscalDocument(
  scope: Scope,
  attachmentId: string,
  fields: FiscalFields,
  correlationId: string,
) {
  const { identity, side, orderId } = scope;
  return getDb().transaction(async (tx) => {
    const { order } = await requireOrderAccess(
      tx,
      identity,
      side,
      orderId,
      true,
    );
    assertNotCancelled(order);
    const [attachment] = await tx
      .select({ id: purchaseOrderAttachments.objectId })
      .from(purchaseOrderAttachments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, purchaseOrderAttachments.objectId),
      )
      .where(
        and(
          eq(purchaseOrderAttachments.purchaseOrderId, orderId),
          eq(purchaseOrderAttachments.objectId, attachmentId),
          eq(purchaseOrderAttachments.kind, "INVOICE"),
          eq(privateStorageObjects.entityType, ORDER_ATTACHMENT_ENTITY_TYPE),
          eq(privateStorageObjects.entityId, orderId),
          eq(privateStorageObjects.scanStatus, "CLEAN"),
          gt(privateStorageObjects.retainUntil, new Date()),
        ),
      );
    if (!attachment) notFound();
    return insertDocument(
      tx,
      scope,
      attachment.id,
      fields,
      "ATTACHMENT",
      correlationId,
    );
  });
}

async function currentComparison(
  tx: Transaction,
  order: typeof purchaseOrders.$inferSelect,
) {
  const [items, receipts, documents] = await Promise.all([
    tx
      .select()
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, order.id))
      .orderBy(asc(purchaseOrderItems.id)),
    tx
      .select()
      .from(purchaseOrderReceipts)
      .where(eq(purchaseOrderReceipts.purchaseOrderId, order.id))
      .orderBy(asc(purchaseOrderReceipts.id)),
    tx
      .select({
        id: purchaseOrderFiscalDocuments.id,
        objectId: purchaseOrderFiscalDocuments.objectId,
        reference: purchaseOrderFiscalDocuments.reference,
        source: purchaseOrderFiscalDocuments.source,
        fields: purchaseOrderFiscalDocuments.fields,
        scanStatus: privateStorageObjects.scanStatus,
      })
      .from(purchaseOrderFiscalDocuments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, purchaseOrderFiscalDocuments.objectId),
      )
      .where(eq(purchaseOrderFiscalDocuments.purchaseOrderId, order.id))
      .orderBy(asc(purchaseOrderFiscalDocuments.id)),
  ]);
  const superseded = new Set(
    receipts.map((receipt) => receipt.correctsReceiptId),
  );
  const receiptIds = receipts
    .filter(({ id }) => !superseded.has(id))
    .map(({ id }) => id);
  const receivedItems = receiptIds.length
    ? await tx
        .select()
        .from(purchaseOrderReceiptItems)
        .where(inArray(purchaseOrderReceiptItems.receiptId, receiptIds))
    : [];
  const cleanDocuments = documents.filter(
    ({ scanStatus }) => scanStatus === "CLEAN",
  );
  const documentIds = cleanDocuments.map(({ id }) => id);
  const comparison = compareFiscalSources(
    order,
    items,
    receivedItems,
    cleanDocuments,
  );
  const revision = createHash("sha256")
    .update(JSON.stringify([order.id, documentIds, receiptIds, comparison]))
    .digest("hex");
  return {
    documents: documents.map(
      ({ id, reference, source, scanStatus, objectId }) => ({
        id,
        reference: scanStatus === "CLEAN" ? reference : null,
        source,
        scanStatus,
        attachmentId: source === "ATTACHMENT" ? objectId : null,
      }),
    ),
    documentIds,
    receiptIds,
    comparison,
    revision,
  };
}

async function readDecisions(tx: Transaction, orderId: string) {
  return tx
    .select({
      id: purchaseOrderFiscalDecisions.id,
      revision: purchaseOrderFiscalDecisions.revision,
      decision: purchaseOrderFiscalDecisions.decision,
      reason: purchaseOrderFiscalDecisions.reason,
      actor: users.name,
      createdAt: purchaseOrderFiscalDecisions.createdAt,
    })
    .from(purchaseOrderFiscalDecisions)
    .innerJoin(users, eq(users.id, purchaseOrderFiscalDecisions.actorUserId))
    .where(eq(purchaseOrderFiscalDecisions.purchaseOrderId, orderId))
    .orderBy(
      desc(purchaseOrderFiscalDecisions.createdAt),
      desc(purchaseOrderFiscalDecisions.id),
    );
}

export async function readFiscalReconciliation({
  identity,
  side,
  orderId,
}: Scope) {
  return getDb().transaction(async (tx) => {
    const { order } = await requireOrderAccess(
      tx,
      identity,
      side,
      orderId,
      false,
      "share",
    );
    const [current, decisions, [member]] = await Promise.all([
      currentComparison(tx, order),
      readDecisions(tx, orderId),
      tx
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, identity.userId),
            eq(memberships.organizationId, identity.organizationId),
          ),
        ),
    ]);
    const canManage = member?.role === "OWNER" || member?.role === "ADMIN";
    const canWrite =
      order.status !== "CANCELLED" &&
      (canManage ||
        member?.role === (side === "buyer" ? "BUYER_AGENT" : "SALES_AGENT"));
    return {
      ...current,
      decisions,
      canUpload: canWrite,
      canDecide: canWrite && side === "buyer",
      canResolve: canWrite && canManage && side === "buyer",
    };
  });
}

export async function decideFiscalReconciliation(
  { identity, side, orderId }: Scope,
  input: z.infer<typeof fiscalDecisionInput>,
  correlationId: string,
) {
  if (side !== "buyer")
    throw new AuthError(403, "A decisão fiscal cabe ao comprador.");
  return getDb().transaction(async (tx) => {
    const { order } = await requireOrderAccess(
      tx,
      identity,
      side,
      orderId,
      true,
    );
    assertNotCancelled(order);
    if (input.decision === "RESOLVED") {
      const [member] = await tx
        .select({ role: memberships.role })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, identity.userId),
            eq(memberships.organizationId, identity.organizationId),
          ),
        );
      if (member?.role !== "OWNER" && member?.role !== "ADMIN") {
        throw new AuthError(
          403,
          "Apenas responsáveis pelo comprador podem resolver divergências.",
        );
      }
    }
    const current = await currentComparison(tx, order);
    if (input.revision !== current.revision)
      throw new AuthError(
        409,
        "A conciliação mudou. Atualize antes de decidir.",
      );
    if (current.documents.some(({ scanStatus }) => scanStatus === "PENDING"))
      throw new AuthError(
        409,
        "Aguarde a inspeção dos documentos fiscais pendentes.",
      );
    if (!current.documentIds.length || !current.receiptIds.length)
      throw new AuthError(
        409,
        "A conciliação exige documento fiscal e recebimento.",
      );

    const [last] = await readDecisions(tx, orderId);
    const hasDifference = current.comparison.some(({ different }) => different);
    const previous = last?.revision === current.revision ? last.decision : null;
    const allowed =
      input.decision === "RESOLVED"
        ? last?.decision === "DIVERGENT"
        : last?.decision !== "DIVERGENT" &&
          previous === null &&
          (input.decision === "DIVERGENT" ? hasDifference : !hasDifference);
    if (!allowed)
      throw new AuthError(
        409,
        "Decisão incompatível com o estado da conciliação.",
      );

    const [decision] = await tx
      .insert(purchaseOrderFiscalDecisions)
      .values({
        ...input,
        purchaseOrderId: orderId,
        actorOrganizationId: identity.organizationId,
        actorUserId: identity.userId,
        comparison: current.comparison,
        documentIds: current.documentIds,
        receiptIds: current.receiptIds,
      })
      .returning({ id: purchaseOrderFiscalDecisions.id });
    await recordAuditEvent(tx, {
      organizationId: identity.organizationId,
      actorUserId: identity.userId,
      action: "order.fiscal.reconciliation.decide",
      entityType,
      entityId: decision.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        purchaseOrderId: orderId,
        decision: input.decision,
        reason: input.reason,
        previousDecisionId: last?.id,
      },
    });
    return decision;
  });
}

export async function downloadNfe(
  { identity, side, orderId }: Scope,
  documentId: string,
  correlationId: string,
) {
  return getDb().transaction(async (tx) => {
    await requireOrderAccess(tx, identity, side, orderId, false);
    const [document] = await tx
      .select({
        objectId: purchaseOrderFiscalDocuments.objectId,
        owner: purchaseOrderFiscalDocuments.uploadedByOrganizationId,
      })
      .from(purchaseOrderFiscalDocuments)
      .where(
        and(
          eq(purchaseOrderFiscalDocuments.id, documentId),
          eq(purchaseOrderFiscalDocuments.purchaseOrderId, orderId),
          eq(purchaseOrderFiscalDocuments.source, "NFE_XML"),
        ),
      );
    if (!document) notFound();
    const storage = createScopedPrivateStorage(
      async (entity, operation) =>
        entity.type === entityType &&
        entity.id === orderId &&
        operation === "download"
          ? document.owner
          : null,
      undefined,
      { metadata: createStorageMetadata(() => tx) },
    );
    const response = await storage.download(
      { type: entityType, id: orderId },
      document.objectId,
    );
    await recordAuditEvent(tx, {
      organizationId: identity.organizationId,
      actorUserId: identity.userId,
      action: "order.fiscal.document.download",
      entityType,
      entityId: documentId,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: { purchaseOrderId: orderId },
    });
    return response;
  });
}
