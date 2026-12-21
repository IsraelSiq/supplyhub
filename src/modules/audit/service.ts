import { isIP } from "node:net";
import type { Database } from "@/db";
import { auditLogs, type auditOutcome, type auditSource } from "@/db/schema";
import type { Transaction } from "@/modules/auth-orgs/session";
import {
  getCurrentCorrelationId,
  normalizeCorrelationId,
  resolveCorrelationId,
} from "./correlation";
import { computeRetainUntil } from "./retention";
import { sanitizeAuditMetadata } from "./sanitize";

export const AUDIT_SCHEMA_VERSION = 1;

export type AuditOutcome = (typeof auditOutcome.enumValues)[number];
export type AuditSource = (typeof auditSource.enumValues)[number];

export type AuditEventInput = {
  organizationId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome: AuditOutcome;
  source: AuditSource;
  correlationId?: string | null;
  ip?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: Date;
  retentionDays?: number;
};

export type AuditLogInsert = typeof auditLogs.$inferInsert;

function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const trimmed = ip.trim();
  if (!trimmed || trimmed === "unknown" || trimmed.includes("%")) return null;
  return isIP(trimmed) ? trimmed.toLowerCase() : null;
}

export function buildAuditRecord(input: AuditEventInput): AuditLogInsert {
  const action = input.action.trim();
  const entityType = input.entityType.trim();
  if (!action || !entityType) {
    throw new Error("Evento de auditoria exige action e entityType.");
  }
  const createdAt = input.createdAt ?? new Date();
  return {
    schemaVersion: AUDIT_SCHEMA_VERSION,
    organizationId: input.organizationId ?? null,
    actorUserId: input.actorUserId ?? null,
    action,
    entityType,
    entityId: input.entityId ?? null,
    correlationId:
      normalizeCorrelationId(input.correlationId) ??
      getCurrentCorrelationId() ??
      resolveCorrelationId(),
    outcome: input.outcome,
    source: input.source,
    metadata: sanitizeAuditMetadata(input.metadata),
    ip: normalizeIp(input.ip),
    retainUntil: computeRetainUntil(createdAt, input.retentionDays),
    createdAt,
  };
}

export async function recordAuditEvent(
  db: Pick<Database | Transaction, "insert">,
  input: AuditEventInput,
) {
  const record = buildAuditRecord(input);
  await db.insert(auditLogs).values(record);
  return record;
}
