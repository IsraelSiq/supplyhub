import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { vi } from "vitest";
import { POST as register } from "@/app/api/auth/register/route";
import { closeDb, getDb } from "@/db";
import { memberships, users } from "@/db/schema";
import { getSession, sessionCookie } from "@/modules/auth-orgs/session";
import { createSession } from "@/modules/auth-orgs/session";
import type { MembershipRole } from "@/modules/auth-orgs/rbac";

export const origin = "http://localhost:3000";
export const managementUrl = process.env.AUTH_ORGS_TEST_DATABASE_URL;

export function cnpj(seed: number) {
  const base = String(seed).padStart(8, "0").slice(-8) + "0001";
  const digit = (digits: string) => {
    const weights =
      digits.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = [...digits].reduce(
      (total, char, index) => total + Number(char) * weights[index],
      0,
    );
    const rest = sum % 11;
    return rest < 2 ? "0" : String(11 - rest);
  };
  const first = digit(base);
  return base + first + digit(base + first);
}

export function request(
  method: string,
  path: string,
  body?: object,
  requestOrigin = origin,
) {
  return new Request(origin + path, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(body && { "Content-Type": "application/json" }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

export function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

export async function createTestDatabase(prefix: string) {
  const name = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(managementUrl!);
  const admin = postgres(url.toString(), { max: 1 });
  await admin`CREATE DATABASE ${admin(name)}`;
  url.pathname = `/${name}`;
  vi.stubEnv("DATABASE_URL", url.toString());
  await migrate(getDb(), { migrationsFolder: "drizzle" });
  return async () => {
    await closeDb();
    await admin`DROP DATABASE ${admin(name)}`;
    await admin.end();
    vi.unstubAllEnvs();
  };
}

export type Kind = "BUYER" | "SUPPLIER" | "HYBRID";

export async function registerCompany(seed: number, kind: Kind) {
  const response = await register(
    request("POST", "/api/auth/register", {
      name: `Responsável ${seed}`,
      legalName: `Empresa ${seed}`,
      cnpj: cnpj(seed),
      email: `empresa${seed}@example.com`,
      password: "uma senha longa e exclusiva de teste",
      kind,
      cep: "01001-000",
      state: "SP",
      city: "São Paulo",
      addressLine: "Praça da Sé, 1",
    }),
  );
  if (response.status !== 201) {
    throw new Error(`register failed: ${await response.text()}`);
  }
  const header = response.headers.get("set-cookie")!;
  const token = header.split(";")[0].slice(sessionCookie.length + 1);
  const identity = (await getSession(token))!;
  return { token, ...identity };
}

export async function addMember(
  organizationId: string,
  role: MembershipRole,
  email: string,
) {
  return getDb().transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email, name: email })
      .returning({ id: users.id });
    const [membership] = await tx
      .insert(memberships)
      .values({ organizationId, userId: user.id, role })
      .returning({ id: memberships.id });
    return { token: await createSession(tx, membership.id), userId: user.id };
  });
}

export async function promoteToPlatformAdmin(userId: string) {
  await getDb()
    .update(users)
    .set({ platformRole: "PLATFORM_ADMIN" })
    .where(eq(users.id, userId));
}
