import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { authSessions, memberships, organizations } from "@/db/schema";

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

export async function getSession(
  token: string | undefined,
): Promise<TenantIdentity | null> {
  const hash = tokenHash(token);
  if (!hash) return null;

  const [identity] = await getDb()
    .select({
      organizationId: memberships.organizationId,
      userId: memberships.userId,
    })
    .from(authSessions)
    .innerJoin(memberships, eq(memberships.id, authSessions.membershipId))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(authSessions.tokenHash, hash),
        gt(authSessions.expiresAt, sql`now()`),
        ne(organizations.status, "SUSPENDED"),
      ),
    );
  return identity ?? null;
}
