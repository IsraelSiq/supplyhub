import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { authSessions, memberships, organizations, users } from "@/db/schema";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const sessionCookie =
  process.env.NODE_ENV === "production"
    ? "__Host-supplyhub_session"
    : "supplyhub_session";
export const sessionSeconds = 60 * 60 * 24 * 7;
export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
} as const;

export type TenantIdentity = Pick<
  typeof memberships.$inferSelect,
  "organizationId" | "userId"
>;

function tokenHash(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  tx: Transaction,
  membershipId: string,
  previous?: string,
) {
  const token = randomBytes(32).toString("hex");
  await revokeSession(previous, tx);
  await tx.delete(authSessions).where(lt(authSessions.expiresAt, sql`now()`));
  await tx.insert(authSessions).values({
    membershipId,
    tokenHash: tokenHash(token)!,
    expiresAt: new Date(Date.now() + sessionSeconds * 1000),
  });
  return token;
}

export async function revokeSession(
  token: string | undefined,
  db: Database | Transaction = getDb(),
) {
  const hash = tokenHash(token);
  if (hash)
    await db.delete(authSessions).where(eq(authSessions.tokenHash, hash));
}

export type SessionStatus =
  | { status: "active"; identity: TenantIdentity }
  | { status: "suspended"; identity: TenantIdentity }
  | { status: "revoked" }
  | { status: "missing" };

export async function revokeOrganizationSessions(
  tx: Transaction,
  organizationId: string,
  reason:
    "ORGANIZATION_SUSPENDED" | "ORGANIZATION_REACTIVATED" | "LGPD_ANONYMIZED",
) {
  await tx
    .update(authSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        isNull(authSessions.revokedAt),
        inArray(
          authSessions.membershipId,
          tx
            .select({ id: memberships.id })
            .from(memberships)
            .where(eq(memberships.organizationId, organizationId)),
        ),
      ),
    );
}

export async function revokeUserSessions(
  tx: Transaction,
  userId: string,
  reason: "LGPD_ANONYMIZED",
) {
  await tx
    .update(authSessions)
    .set({ revokedAt: new Date(), revokedReason: reason })
    .where(
      and(
        isNull(authSessions.revokedAt),
        inArray(
          authSessions.membershipId,
          tx
            .select({ id: memberships.id })
            .from(memberships)
            .where(eq(memberships.userId, userId)),
        ),
      ),
    );
}

export async function getSessionStatus(
  token: string | undefined,
): Promise<SessionStatus> {
  const hash = tokenHash(token);
  if (!hash) return { status: "missing" };

  const [row] = await getDb()
    .select({
      organizationId: memberships.organizationId,
      userId: memberships.userId,
      userAnonymizedAt: users.anonymizedAt,
      organizationStatus: organizations.status,
      revokedAt: authSessions.revokedAt,
    })
    .from(authSessions)
    .innerJoin(memberships, eq(memberships.id, authSessions.membershipId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(authSessions.tokenHash, hash),
        gt(authSessions.expiresAt, sql`now()`),
      ),
    );
  if (!row) return { status: "missing" };
  if (row.userAnonymizedAt !== null) return { status: "revoked" };
  if (row.organizationStatus === "SUSPENDED") {
    return {
      status: "suspended",
      identity: { organizationId: row.organizationId, userId: row.userId },
    };
  }
  if (row.revokedAt !== null) return { status: "revoked" };
  return {
    status: "active",
    identity: { organizationId: row.organizationId, userId: row.userId },
  };
}

export async function getSession(
  token: string | undefined,
): Promise<TenantIdentity | null> {
  const state = await getSessionStatus(token);
  return state.status === "active" ? state.identity : null;
}
