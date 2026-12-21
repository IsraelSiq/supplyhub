import { lte, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLogs } from "@/db/schema";

const DAY_MS = 86_400_000;

export const DEFAULT_AUDIT_RETENTION_DAYS = 365;
export const MIN_AUDIT_RETENTION_DAYS = 1;
export const MAX_AUDIT_RETENTION_DAYS = 3650;

export function getAuditRetentionDays(
  envValue: string | undefined = process.env.AUDIT_RETENTION_DAYS,
): number {
  if (!envValue) return DEFAULT_AUDIT_RETENTION_DAYS;
  const parsed = Number.parseInt(envValue.trim(), 10);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MIN_AUDIT_RETENTION_DAYS ||
    parsed > MAX_AUDIT_RETENTION_DAYS
  ) {
    return DEFAULT_AUDIT_RETENTION_DAYS;
  }
  return parsed;
}

export function computeRetainUntil(
  createdAt: Date = new Date(),
  retentionDays: number = getAuditRetentionDays(),
): Date {
  const days =
    Number.isSafeInteger(retentionDays) &&
    retentionDays >= MIN_AUDIT_RETENTION_DAYS &&
    retentionDays <= MAX_AUDIT_RETENTION_DAYS
      ? retentionDays
      : DEFAULT_AUDIT_RETENTION_DAYS;
  return new Date(createdAt.getTime() + days * DAY_MS);
}

export async function purgeExpiredAuditLogs(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('supplyhub.audit_retention_purge', 'on', true)`,
    );
    const deleted = await tx
      .delete(auditLogs)
      .where(lte(auditLogs.retainUntil, now))
      .returning({ id: auditLogs.id });
    return deleted.length;
  });
}
