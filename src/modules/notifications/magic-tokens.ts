import { createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLogs, organizations, rfqInvites, rfqs } from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";

const DAY_MS = 86_400_000;
const entityType = "rfq_invite";
const verified = "magic_token.verified";
const rejected = "magic_token.rejected";
const tokenPattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

export function generateMagicToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashMagicToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type MagicInvite = Pick<
  typeof rfqInvites.$inferSelect,
  | "id"
  | "rfqId"
  | "supplierOrganizationId"
  | "status"
  | "magicTokenHash"
  | "tokenExpiresAt"
  | "revokedAt"
  | "viewedAt"
> & {
  rfqStatus: typeof rfqs.$inferSelect.status;
  supplierStatus: typeof organizations.$inferSelect.status;
  deadlineAt: Date | null;
};

type AuditEntry = Pick<
  typeof auditLogs.$inferInsert,
  | "action"
  | "entityId"
  | "organizationId"
  | "actorUserId"
  | "ip"
  | "metadata"
  | "createdAt"
>;

export interface MagicTokenTransaction {
  findInvite(
    lookup: { id: string } | { hash: string },
  ): Promise<MagicInvite | undefined>;
  saveToken(
    id: string,
    hash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<void>;
  markViewed(id: string, now: Date): Promise<void>;
  revoke(
    scope: { id: string } | { rfqId: string },
    now: Date,
  ): Promise<Pick<MagicInvite, "id" | "supplierOrganizationId">[]>;
  countAttempts(
    ip: string | null,
    since: Date,
    inviteId?: string,
  ): Promise<number>;
  audit(entry: AuditEntry): Promise<void>;
}

export interface MagicTokenStore {
  transaction<T>(work: (tx: MagicTokenTransaction) => Promise<T>): Promise<T>;
}

export function createDrizzleMagicTokenStore(
  db: Pick<Database, "transaction">,
  correlationId?: string,
): MagicTokenStore {
  return {
    transaction: (work) =>
      db.transaction((tx) =>
        work({
          async findInvite(lookup) {
            const [invite] = await tx
              .select({
                id: rfqInvites.id,
                rfqId: rfqInvites.rfqId,
                supplierOrganizationId: rfqInvites.supplierOrganizationId,
                status: rfqInvites.status,
                magicTokenHash: rfqInvites.magicTokenHash,
                tokenExpiresAt: rfqInvites.tokenExpiresAt,
                revokedAt: rfqInvites.revokedAt,
                viewedAt: rfqInvites.viewedAt,
                rfqStatus: rfqs.status,
                supplierStatus: organizations.status,
                deadlineAt: rfqs.deadlineAt,
              })
              .from(rfqInvites)
              .innerJoin(rfqs, eq(rfqs.id, rfqInvites.rfqId))
              .innerJoin(
                organizations,
                eq(organizations.id, rfqInvites.supplierOrganizationId),
              )
              .where(
                "id" in lookup
                  ? eq(rfqInvites.id, lookup.id)
                  : eq(rfqInvites.magicTokenHash, lookup.hash),
              )
              .for("update", { of: rfqInvites });
            return invite;
          },
          async saveToken(id, hash, expiresAt, now) {
            await tx
              .update(rfqInvites)
              .set({
                magicTokenHash: hash,
                tokenExpiresAt: expiresAt,
                updatedAt: now,
              })
              .where(eq(rfqInvites.id, id));
          },
          async markViewed(id, now) {
            await tx
              .update(rfqInvites)
              .set({ status: "VIEWED", viewedAt: now, updatedAt: now })
              .where(eq(rfqInvites.id, id));
          },
          revoke(scope, now) {
            return tx
              .update(rfqInvites)
              .set({ revokedAt: now, updatedAt: now })
              .where(
                and(
                  "id" in scope
                    ? eq(rfqInvites.id, scope.id)
                    : eq(rfqInvites.rfqId, scope.rfqId),
                  isNull(rfqInvites.revokedAt),
                ),
              )
              .returning({
                id: rfqInvites.id,
                supplierOrganizationId: rfqInvites.supplierOrganizationId,
              });
          },
          async countAttempts(ip, since, inviteId) {
            const bucket = ip ? sql`host(${ip}::inet)` : sql`'unknown'`;
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtextextended('supplyhub:magic-token:' || ${bucket} || ':' || ${inviteId ?? "rejected"}, 0))`,
            );
            const [attempts] = await tx
              .select({ total: count() })
              .from(auditLogs)
              .where(
                and(
                  eq(auditLogs.entityType, entityType),
                  inviteId
                    ? and(
                        eq(auditLogs.action, verified),
                        eq(auditLogs.entityId, inviteId),
                      )
                    : eq(auditLogs.action, rejected),
                  ip ? eq(auditLogs.ip, ip) : isNull(auditLogs.ip),
                  gt(auditLogs.createdAt, since),
                ),
              );
            return attempts.total;
          },
          async audit(entry) {
            const isMagicLinkEvent =
              entry.action === verified || entry.action === rejected;
            await recordAuditEvent(tx, {
              organizationId: entry.organizationId,
              actorUserId: entry.actorUserId,
              action: entry.action,
              entityType,
              entityId: entry.entityId,
              outcome: entry.action === rejected ? "DENIED" : "SUCCESS",
              source: isMagicLinkEvent ? "MAGIC_LINK" : "SYSTEM",
              correlationId,
              ip: entry.ip,
              metadata: entry.metadata,
              createdAt: entry.createdAt,
            });
          },
        }),
      ),
  };
}

export class TokenRateLimiter {
  constructor(
    private readonly maxAttempts = 10,
    private readonly windowMs = 60_000,
  ) {
    if (
      !Number.isSafeInteger(maxAttempts) ||
      maxAttempts < 1 ||
      !Number.isSafeInteger(windowMs) ||
      windowMs < 1
    ) {
      throw new Error("Limite de tentativas inválido.");
    }
  }

  async allows(
    tx: MagicTokenTransaction,
    ip: string | null,
    now: Date,
    inviteId?: string,
  ) {
    return (
      (await tx.countAttempts(
        ip,
        new Date(now.getTime() - this.windowMs),
        inviteId,
      )) < this.maxAttempts
    );
  }
}

type Rejection = "invalid" | "expired" | "revoked" | "inactive";
type InviteAccess = Pick<
  MagicInvite,
  "id" | "rfqId" | "supplierOrganizationId"
>;
export type MagicTokenVerification =
  | { ok: true; invite: InviteAccess }
  | { ok: false; reason: Rejection | "rate_limited" };

function inactiveReason(
  invite: MagicInvite,
  now: Date,
): Exclude<Rejection, "invalid"> | undefined {
  if (
    invite.revokedAt ||
    invite.status === "REVOKED" ||
    invite.rfqStatus === "CLOSED" ||
    invite.rfqStatus === "CANCELLED"
  )
    return "revoked";
  if (
    invite.status === "EXPIRED" ||
    invite.rfqStatus === "EXPIRED" ||
    (invite.deadlineAt && invite.deadlineAt <= now)
  )
    return "expired";
  if (
    invite.supplierStatus === "SUSPENDED" ||
    invite.rfqStatus !== "OPEN" ||
    (invite.status !== "PENDING" && invite.status !== "VIEWED")
  ) {
    return "inactive";
  }
}

export class MagicTokenService {
  constructor(
    private readonly store: MagicTokenStore,
    private readonly limiter = new TokenRateLimiter(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  issueToken(
    inviteId: string,
    options: { ttlMs?: number; actorUserId?: string } = {},
  ) {
    return this.issue(inviteId, generateMagicToken(), false, options);
  }

  issueDeliveryToken(inviteId: string, secret: string) {
    if (!/^[0-9a-f]{64}$/i.test(secret))
      throw new Error("NOTIFICATIONS_MAGIC_SECRET inválido.");
    const token = createHmac("sha256", Buffer.from(secret, "hex"))
      .update(`supplyhub:rfq-invite-delivery:v1:${inviteId.toLowerCase()}`)
      .digest("base64url");
    return this.issue(inviteId, token, true, {});
  }

  private issue(
    inviteId: string,
    token: string,
    reuse: boolean,
    { ttlMs = DAY_MS, actorUserId }: { ttlMs?: number; actorUserId?: string },
  ) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0)
      throw new Error("Validade do token inválida.");
    return this.store.transaction(async (tx) => {
      const invite = await tx.findInvite({ id: inviteId });
      const now = this.clock();
      if (!invite || inactiveReason(invite, now))
        throw new Error("Convite indisponível.");
      const hash = hashMagicToken(token);
      if (reuse && invite.magicTokenHash) {
        if (
          invite.magicTokenHash !== hash ||
          !invite.tokenExpiresAt ||
          invite.tokenExpiresAt <= now
        ) {
          throw new Error("O convite já tem um token diferente ou expirado.");
        }
        return { token, expiresAt: invite.tokenExpiresAt };
      }
      const expiresAt = new Date(
        Math.min(
          now.getTime() + ttlMs,
          invite.deadlineAt?.getTime() ?? Infinity,
        ),
      );
      if (!Number.isFinite(expiresAt.getTime()))
        throw new Error("Validade do token inválida.");
      await tx.saveToken(inviteId, hash, expiresAt, now);
      await tx.audit({
        action: "magic_token.issued",
        entityId: invite.id,
        organizationId: invite.supplierOrganizationId,
        actorUserId,
        createdAt: now,
      });
      return { token, expiresAt };
    });
  }

  verifyToken(
    token: string,
    callerIp?: string,
  ): Promise<MagicTokenVerification> {
    const ip =
      callerIp && !callerIp.includes("%") && isIP(callerIp) ? callerIp : null;
    return this.store.transaction(async (tx) => {
      const invite = tokenPattern.test(token)
        ? await tx.findInvite({ hash: hashMagicToken(token) })
        : undefined;
      const now = this.clock();
      const reason = !invite
        ? "invalid"
        : (inactiveReason(invite, now) ??
          (!invite.tokenExpiresAt || invite.tokenExpiresAt <= now
            ? "expired"
            : undefined));
      const context = {
        organizationId: invite?.supplierOrganizationId,
        entityId: invite?.id,
        ip,
        createdAt: now,
      };
      if (!invite || reason) {
        if (!(await this.limiter.allows(tx, ip, now))) {
          return { ok: false, reason: "rate_limited" };
        }
        await tx.audit({
          ...context,
          action: rejected,
          metadata: { reason: reason ?? "invalid" },
        });
        return { ok: false, reason: reason ?? "invalid" };
      }
      if (!(await this.limiter.allows(tx, ip, now, invite.id))) {
        return { ok: false, reason: "rate_limited" };
      }
      if (invite.status === "PENDING") await tx.markViewed(invite.id, now);
      await tx.audit({ ...context, action: verified });
      const { id, rfqId, supplierOrganizationId } = invite;
      return { ok: true, invite: { id, rfqId, supplierOrganizationId } };
    });
  }

  async revokeInviteToken(id: string, actorUserId?: string) {
    return (await this.revoke({ id }, actorUserId)) > 0;
  }

  revokeRfqTokens(rfqId: string, actorUserId?: string) {
    return this.revoke({ rfqId }, actorUserId);
  }

  private revoke(
    scope: { id: string } | { rfqId: string },
    actorUserId?: string,
  ) {
    return this.store.transaction(async (tx) => {
      const now = this.clock();
      const invites = await tx.revoke(scope, now);
      for (const invite of invites) {
        await tx.audit({
          action: "magic_token.revoked",
          entityId: invite.id,
          organizationId: invite.supplierOrganizationId,
          actorUserId,
          createdAt: now,
        });
      }
      return invites.length;
    });
  }
}
