import { asc, eq, lte, lt, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  authCredentials,
  authLoginAttempts,
  memberships,
  organizations,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import {
  AuthError,
  isUniqueViolation,
  SUSPENDED_ORGANIZATION_MESSAGE,
} from "./errors";
import { hashPassword, verifyPassword } from "./password";
import { createSession } from "./session";
import { companyFlags, type RegistrationInput } from "./validation";

export type AuthAuditContext = {
  correlationId?: string;
  ip?: string;
};

export async function registerCompany(
  input: RegistrationInput,
  previous?: string,
  audit?: AuthAuditContext,
) {
  const { kind, email, name, password, ...data } = input;
  const passwordHash = await hashPassword(password);
  try {
    return await getDb().transaction(async (tx) => {
      const [organization] = await tx
        .insert(organizations)
        .values({ ...data, ...companyFlags(kind), email })
        .returning({ id: organizations.id });
      const [user] = await tx
        .insert(users)
        .values({ email, name })
        .returning({ id: users.id });
      await tx
        .insert(authCredentials)
        .values({ userId: user.id, passwordHash });
      const [membership] = await tx
        .insert(memberships)
        .values({
          organizationId: organization.id,
          userId: user.id,
          role: "OWNER",
        })
        .returning({ id: memberships.id });
      await recordAuditEvent(tx, {
        organizationId: organization.id,
        actorUserId: user.id,
        action: "auth.registered",
        entityType: "organization",
        entityId: organization.id,
        outcome: "SUCCESS",
        source: "AUTH",
        correlationId: audit?.correlationId,
        ip: audit?.ip,
        metadata: { kind },
      });
      return createSession(tx, membership.id, previous);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AuthError(409, "Já existe um cadastro com estes dados.");
    }
    throw error;
  }
}

async function registerLoginAttempt(key: string) {
  const db = getDb();
  await db.execute(sql`
    DELETE FROM ${authLoginAttempts} AS attempt
    WHERE attempt.email IN (
      SELECT ${authLoginAttempts.email} FROM ${authLoginAttempts}
      WHERE ${authLoginAttempts.resetsAt} <= now()
      ORDER BY ${authLoginAttempts.resetsAt}
      LIMIT 20 FOR UPDATE SKIP LOCKED
    )
  `);
  const expired = lte(authLoginAttempts.resetsAt, sql`now()`);
  const reset = sql`now() + interval '15 minutes'`;
  const [attempt] = await db
    .insert(authLoginAttempts)
    .values({ email: key, attempts: 1, resetsAt: reset })
    .onConflictDoUpdate({
      target: authLoginAttempts.email,
      set: {
        attempts: sql`case when ${expired} then 1 else ${authLoginAttempts.attempts} + 1 end`,
        resetsAt: sql`case when ${expired} then ${reset} else ${authLoginAttempts.resetsAt} end`,
      },
      setWhere: or(expired, lt(authLoginAttempts.attempts, 10)),
    })
    .returning({ attempts: authLoginAttempts.attempts });
  if (!attempt) {
    throw new AuthError(429, "Muitas tentativas. Aguarde alguns minutos.");
  }
}

export async function login(
  { email, password }: { email: string; password: string },
  clientIp: string,
  previous?: string,
  correlationId?: string,
) {
  const limiterKey = JSON.stringify([email, clientIp]);
  await registerLoginAttempt(limiterKey);
  const db = getDb();
  const [identity] = await db
    .select({ passwordHash: authCredentials.passwordHash, userId: users.id })
    .from(users)
    .innerJoin(authCredentials, eq(authCredentials.userId, users.id))
    .where(eq(users.email, email));
  if (!(await verifyPassword(password, identity?.passwordHash)) || !identity) {
    await recordAuditEvent(db, {
      actorUserId: identity?.userId ?? null,
      action: "auth.login",
      entityType: "auth_session",
      entityId: identity?.userId ?? null,
      outcome: "FAILURE",
      source: "AUTH",
      correlationId,
      ip: clientIp,
      metadata: { reason: "invalid_credentials" },
    });
    throw new AuthError(401, "E-mail ou senha inválidos.");
  }

  const result = await db.transaction(async (tx) => {
    const [currentUser] = await tx
      .select({ anonymizedAt: users.anonymizedAt })
      .from(users)
      .where(eq(users.id, identity.userId));
    if (!currentUser || currentUser.anonymizedAt !== null) {
      throw new AuthError(401, "E-mail ou senha inválidos.");
    }

    const userMemberships = await tx
      .select({
        id: memberships.id,
        organizationId: memberships.organizationId,
        organizationStatus: organizations.status,
      })
      .from(memberships)
      .innerJoin(
        organizations,
        eq(organizations.id, memberships.organizationId),
      )
      .where(eq(memberships.userId, identity.userId))
      .orderBy(asc(memberships.createdAt), asc(memberships.id));

    const activeMembership = userMemberships.find(
      (row) => row.organizationStatus !== "SUSPENDED",
    );
    if (!activeMembership) {
      const suspendedMembership = userMemberships.find(
        (row) => row.organizationStatus === "SUSPENDED",
      );
      if (suspendedMembership) {
        return {
          status: "suspended" as const,
          organizationId: suspendedMembership.organizationId,
        };
      }
      throw new AuthError(401, "E-mail ou senha inválidos.");
    }
    await tx
      .delete(authLoginAttempts)
      .where(eq(authLoginAttempts.email, limiterKey));
    await recordAuditEvent(tx, {
      organizationId: activeMembership.organizationId,
      actorUserId: identity.userId,
      action: "auth.login",
      entityType: "auth_session",
      entityId: activeMembership.id,
      outcome: "SUCCESS",
      source: "AUTH",
      correlationId,
      ip: clientIp,
    });
    return {
      status: "ok" as const,
      token: await createSession(tx, activeMembership.id, previous),
    };
  });

  if (result.status === "suspended") {
    await recordAuditEvent(db, {
      organizationId: result.organizationId,
      actorUserId: identity.userId,
      action: "auth.login",
      entityType: "organization",
      entityId: result.organizationId,
      outcome: "DENIED",
      source: "AUTH",
      correlationId,
      ip: clientIp,
      metadata: { reason: "organization_suspended" },
    });
    throw new AuthError(
      403,
      SUSPENDED_ORGANIZATION_MESSAGE,
      "ORGANIZATION_SUSPENDED",
    );
  }
  return result.token;
}
