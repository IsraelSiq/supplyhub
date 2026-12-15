import { and, asc, eq, lte, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  authCredentials,
  authLoginAttempts,
  memberships,
  organizations,
  users,
} from "@/db/schema";
import { AuthError, isUniqueViolation } from "./errors";
import { hashPassword, verifyPassword } from "./password";
import { createSession } from "./session";
import { companyFlags, type RegistrationInput } from "./validation";

export async function registerCompany(
  input: RegistrationInput,
  previous?: string,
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
  if (!attempt)
    throw new AuthError(429, "Muitas tentativas. Aguarde alguns minutos.");
}

export async function login(
  { email, password }: { email: string; password: string },
  clientIp: string,
  previous?: string,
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
    throw new AuthError(401, "E-mail ou senha inválidos.");
  }

  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(
        organizations,
        eq(organizations.id, memberships.organizationId),
      )
      .where(
        and(
          eq(memberships.userId, identity.userId),
          ne(organizations.status, "SUSPENDED"),
        ),
      )
      .orderBy(asc(memberships.createdAt), asc(memberships.id))
      .limit(1);
    if (!membership) throw new AuthError(401, "E-mail ou senha inválidos.");
    await tx
      .delete(authLoginAttempts)
      .where(eq(authLoginAttempts.email, limiterKey));
    return createSession(tx, membership.id, previous);
  });
}
