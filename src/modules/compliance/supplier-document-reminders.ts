import "server-only";

import { and, asc, eq, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  organizationDocuments as documents,
  organizations,
  outboxEvents,
  privateStorageObjects,
} from "@/db/schema";
import { getCurrentCorrelationId, resolveCorrelationId } from "@/modules/audit";
import { deleteStoredObjectKey } from "@/modules/storage";
import { SUPPLIER_DOCUMENT_ENTITY } from "./supplier-documents";

const type = "SUPPLIER_DOCUMENT_EXPIRING";
const email = z.email();

function eligible(now: Date) {
  const today = now.toISOString().slice(0, 10);
  const remaining = sql<number>`${documents.validUntil} - ${today}::date`;
  return {
    threshold: sql<number>`case when ${remaining} <= 7 then 7 else 30 end`,
    filters: [
      isNull(documents.supersededAt),
      isNotNull(documents.storageObjectId),
      eq(organizations.isSupplier, true),
      isNull(organizations.anonymizedAt),
      sql`${organizations.status} <> 'SUSPENDED'`,
      sql`${remaining} between 0 and 30`,
    ],
  };
}

export async function enqueueSupplierDocumentReminders(
  db: Database,
  now = new Date(),
) {
  const { filters, threshold } = eligible(now);
  const candidates = await db
    .select({
      id: documents.id,
      documentType: documents.type,
      validUntil: documents.validUntil,
      recipient: organizations.email,
      threshold,
    })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(
      and(
        ...filters,
        isNotNull(organizations.email),
        sql`${organizations.email} ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'`,
        notExists(
          db
            .select({ id: outboxEvents.id })
            .from(outboxEvents)
            .where(
              and(
                eq(outboxEvents.type, type),
                eq(outboxEvents.channel, "EMAIL"),
                eq(outboxEvents.aggregateId, documents.id),
                sql`${outboxEvents.idempotencyKey} = (${threshold})::text`,
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(documents.validUntil), asc(documents.id))
    .limit(100);

  const rows = candidates.flatMap((candidate) => {
    const recipient = email.safeParse(candidate.recipient);
    if (!candidate.validUntil || !recipient.success) return [];
    const idempotencyKey = String(candidate.threshold);
    return [
      {
        type,
        channel: "EMAIL" as const,
        aggregateType: SUPPLIER_DOCUMENT_ENTITY,
        aggregateId: candidate.id,
        idempotencyKey,
        correlationId: getCurrentCorrelationId() ?? resolveCorrelationId(),
        payload: {
          recipientEmail: recipient.data,
          event: {
            documentType: candidate.documentType,
            validUntil: candidate.validUntil,
            threshold: candidate.threshold,
          },
        },
      },
    ];
  });
  if (rows.length)
    await db.insert(outboxEvents).values(rows).onConflictDoNothing();
}

export async function supplierDocumentReminderIsCurrent(
  db: Database,
  id: string,
  recipient: string,
  days: number,
  now = new Date(),
) {
  const { filters, threshold } = eligible(now);
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(
      and(
        ...filters,
        eq(documents.id, id),
        eq(organizations.email, recipient),
        sql`${threshold} = ${days}`,
      ),
    );
  return !!row;
}

export async function purgeSupplierDocumentFiles(
  db: Database,
  now = new Date(),
) {
  const files = await db
    .select({ id: privateStorageObjects.id, key: privateStorageObjects.key })
    .from(privateStorageObjects)
    .innerJoin(
      organizations,
      eq(organizations.id, privateStorageObjects.organizationId),
    )
    .where(
      and(
        eq(privateStorageObjects.entityType, SUPPLIER_DOCUMENT_ENTITY),
        sql`
      (${privateStorageObjects.retainUntil} <= ${now.toISOString()}::timestamptz
        or ${organizations.anonymizedAt} is not null)
    `,
      ),
    )
    .orderBy(
      asc(privateStorageObjects.retainUntil),
      asc(privateStorageObjects.id),
    )
    .limit(100);
  for (const file of files) {
    if (!(await deleteStoredObjectKey(file.key))) continue;
    await db.transaction(async (tx) => {
      await tx
        .update(documents)
        .set({ reviewReason: null })
        .where(eq(documents.storageObjectId, file.id));
      await tx
        .delete(privateStorageObjects)
        .where(eq(privateStorageObjects.id, file.id));
    });
  }
}
