import { desc, eq, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "@/db";
import {
  auditLogs,
  canonicalProducts,
  categories,
  organizations,
  outboxEvents,
  purchaseOrders,
  quotes,
  rfqs,
  segments,
  supplierOffers,
  users,
} from "@/db/schema";

const count = sql<number>`count(*)::int`;

async function countBy<S extends string>(
  db: Database,
  table: PgTable,
  column: PgColumn,
): Promise<Partial<Record<S, number>>> {
  const rows = await db
    .select({ key: sql<S>`${column}`, count })
    .from(table)
    .groupBy(column);
  return Object.fromEntries(rows.map((row) => [row.key, row.count])) as Partial<
    Record<S, number>
  >;
}

async function total(db: Database, table: PgTable) {
  const [row] = await db.select({ count }).from(table);
  return row?.count ?? 0;
}

export async function getOperationalSnapshot(db: Database) {
  const [
    organizationStatus,
    [roles],
    userCount,
    segmentCount,
    categoryCount,
    productCount,
    offerStatus,
    rfqStatus,
    quoteStatus,
    orderStatus,
    outboxStatus,
    [oldestPending],
    failedEvents,
    recentAudit,
  ] = await Promise.all([
    countBy<"PENDING" | "ACTIVE" | "SUSPENDED">(
      db,
      organizations,
      organizations.status,
    ),
    db
      .select({
        buyers: sql<number>`count(*) filter (where ${organizations.isBuyer})::int`,
        suppliers: sql<number>`count(*) filter (where ${organizations.isSupplier})::int`,
      })
      .from(organizations),
    total(db, users),
    total(db, segments),
    total(db, categories),
    total(db, canonicalProducts),
    countBy<"true" | "false">(db, supplierOffers, supplierOffers.isActive),
    countBy<string>(db, rfqs, rfqs.status),
    countBy<string>(db, quotes, quotes.status),
    countBy<string>(db, purchaseOrders, purchaseOrders.status),
    countBy<"PENDING" | "PROCESSING" | "SENT" | "FAILED">(
      db,
      outboxEvents,
      outboxEvents.status,
    ),
    db
      .select({ createdAt: sql<Date | null>`min(${outboxEvents.createdAt})` })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, "PENDING")),
    db
      .select({
        id: outboxEvents.id,
        type: outboxEvents.type,
        attempts: outboxEvents.attempts,
        lastError: outboxEvents.lastError,
        createdAt: outboxEvents.createdAt,
      })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, "FAILED"))
      .orderBy(desc(outboxEvents.createdAt))
      .limit(5),
    db
      .select({
        id: auditLogs.id,
        schemaVersion: auditLogs.schemaVersion,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        correlationId: auditLogs.correlationId,
        outcome: auditLogs.outcome,
        source: auditLogs.source,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
        actorName: users.name,
        organizationName: organizations.legalName,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .leftJoin(organizations, eq(organizations.id, auditLogs.organizationId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(10),
  ]);

  const oldest = oldestPending?.createdAt;
  return {
    organizations: {
      total:
        (organizationStatus.PENDING ?? 0) +
        (organizationStatus.ACTIVE ?? 0) +
        (organizationStatus.SUSPENDED ?? 0),
      pending: organizationStatus.PENDING ?? 0,
      active: organizationStatus.ACTIVE ?? 0,
      suspended: organizationStatus.SUSPENDED ?? 0,
      buyers: roles?.buyers ?? 0,
      suppliers: roles?.suppliers ?? 0,
    },
    users: userCount,
    catalog: {
      segments: segmentCount,
      categories: categoryCount,
      products: productCount,
      activeOffers: offerStatus.true ?? 0,
      inactiveOffers: offerStatus.false ?? 0,
    },
    rfqs: rfqStatus,
    quotes: quoteStatus,
    orders: orderStatus,
    outbox: {
      pending: outboxStatus.PENDING ?? 0,
      processing: outboxStatus.PROCESSING ?? 0,
      sent: outboxStatus.SENT ?? 0,
      failed: outboxStatus.FAILED ?? 0,
      oldestPendingAt: oldest ? new Date(oldest) : null,
    },
    failedEvents,
    recentAudit,
  };
}

export type OperationalSnapshot = Awaited<
  ReturnType<typeof getOperationalSnapshot>
>;
