import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as register } from "@/app/api/auth/register/route";
import {
  GET as getCompany,
  PUT as updateCompany,
} from "@/app/api/organizations/me/route";
import { closeDb, getDb } from "@/db";
import {
  authCredentials,
  authLoginAttempts,
  authSessions,
  memberships,
  organizationAddresses,
  organizations,
  supplierCoverageAreas,
} from "@/db/schema";
import { getSession, sessionCookie } from "./session";
import { withTenant } from "./tenant";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

const origin = "http://localhost:3000";
const managementUrl = process.env.AUTH_ORGS_TEST_DATABASE_URL;

const companyA = {
  name: "Responsável A",
  legalName: "Empresa A",
  cnpj: "11.222.333/0001-81",
  email: "a@example.com",
  password: "uma senha longa e exclusiva de teste",
  kind: "HYBRID",
  cep: "01001-000",
  state: "SP",
  city: "São Paulo",
  addressLine: "Praça da Sé, 1",
};
const companyB = {
  ...companyA,
  name: "Responsável B",
  legalName: "Empresa B",
  cnpj: "04.252.011/0001-10",
  email: "b@example.com",
  kind: "SUPPLIER",
};

function request(
  method: string,
  path: string,
  body?: object,
  requestOrigin = origin,
  headers?: Record<string, string>,
) {
  return new Request(origin + path, {
    method,
    headers: {
      Origin: requestOrigin,
      ...(body && { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

function readToken(response: Response) {
  const value = response.headers.get("set-cookie");
  expect(value).toContain("HttpOnly");
  expect(value).toContain("SameSite=lax");
  expect(value).toContain("Path=/");
  expect(value).toMatch(new RegExp(`^${sessionCookie}=[a-f0-9]{64};`));
  return value!.split(";")[0].slice(sessionCookie.length + 1);
}

function profile(company: typeof companyA) {
  const { email, legalName, cnpj, kind, cep, state, city, addressLine } =
    company;
  return {
    email,
    legalName,
    cnpj,
    kind,
    cep,
    state,
    city,
    addressLine,
    tradeName: "Fantasia",
    phone: null,
    whatsapp: null,
    addresses: [{ label: "Depósito", cep, state, city, addressLine }],
    coverage: [
      { type: "BRASIL" },
      { type: "STATE", state: "RJ" },
      { type: "CITY", state, city },
      { type: "CEP_RANGE", cepStart: "01000-000", cepEnd: "02000-000" },
    ],
  };
}

describe.skipIf(!managementUrl)("auth-orgs em PostgreSQL", () => {
  const dbName = `supplyhub_auth_test_${randomUUID().replaceAll("-", "")}`;
  let admin: postgres.Sql | undefined;
  let created = false;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    const dbUrl = new URL(managementUrl!);
    admin = postgres(dbUrl.toString(), { max: 1 });
    await admin`CREATE DATABASE ${admin(dbName)}`;
    created = true;
    dbUrl.pathname = `/${dbName}`;
    vi.stubEnv("DATABASE_URL", dbUrl.toString());
    await migrate(getDb(), { migrationsFolder: "drizzle" });

    for (const company of [companyA, companyB]) {
      cookie.value = undefined;
      const response = await register(
        request("POST", "/api/auth/register", company),
      );
      expect(response.status, await response.clone().text()).toBe(201);
      cookie.value = readToken(response);
      if (company === companyA) tokenA = cookie.value;
      else tokenB = cookie.value;
      const saved = await updateCompany(
        request("PUT", "/api/organizations/me", profile(company)),
      );
      expect(saved.status, await saved.clone().text()).toBe(200);
    }
  }, 30_000);

  afterAll(async () => {
    await closeDb();
    if (created && admin) await admin`DROP DATABASE ${admin(dbName)}`;
    await admin?.end();
    vi.unstubAllEnvs();
  });

  it("registra donos e guarda somente hashes; exige sessão e mesma origem", async () => {
    cookie.value = undefined;
    expect(
      (await getCompany(request("GET", "/api/organizations/me"))).status,
    ).toBe(401);
    expect(
      (
        await updateCompany(
          request(
            "PUT",
            "/api/organizations/me",
            profile(companyA),
            "https://external.example",
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await updateCompany(
          request("PUT", "/api/organizations/me", profile(companyA)),
        )
      ).status,
    ).toBe(401);

    expect(
      await getDb().select({ role: memberships.role }).from(memberships),
    ).toEqual([{ role: "OWNER" }, { role: "OWNER" }]);
    const stored = await getDb().select().from(authSessions);
    expect(stored).toHaveLength(2);
    expect(stored.map((session) => session.tokenHash)).not.toContain(tokenA);
    expect(stored.map((session) => session.tokenHash)).not.toContain(tokenB);
    const credentials = await getDb().select().from(authCredentials);
    expect(credentials).toHaveLength(2);
    expect(credentials[0].passwordHash).toMatch(/^scrypt-/);
    expect(credentials[0].passwordHash).not.toBe(credentials[1].passwordHash);
  });

  it("edita endereços e quatro tipos de cobertura só na empresa da sessão", async () => {
    cookie.value = tokenA;
    const saved = await updateCompany(
      request("PUT", "/api/organizations/me", {
        ...profile(companyA),
        tradeName: "Marca A",
      }),
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    const response = await getCompany(request("GET", "/api/organizations/me"));
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.company).toMatchObject({
      legalName: "Empresa A",
      tradeName: "Marca A",
    });
    expect(body.addresses).toEqual([
      expect.objectContaining({ cep: "01001000", label: "Depósito" }),
    ]);
    expect(
      body.coverage.map((area: { type: string }) => area.type).sort(),
    ).toEqual(["BRASIL", "CEP_RANGE", "CITY", "STATE"]);
    expect(
      (
        await updateCompany(
          request("PUT", "/api/organizations/me", {
            ...profile(companyA),
            organizationId: (await getSession(tokenB))!.organizationId,
          }),
        )
      ).status,
    ).toBe(400);
    cookie.value = tokenB;
    expect(
      await (await getCompany(request("GET", "/api/organizations/me"))).json(),
    ).toMatchObject({
      company: { legalName: "Empresa B", tradeName: "Fantasia" },
    });
  });

  it("preserva endereços atualizados por outra aba ao salvar apenas os dados da empresa", async () => {
    cookie.value = tokenB;
    const { addresses, ...companyData } = profile(companyB);
    const editedAddresses = [{ ...addresses[0], label: "Depósito atualizado" }];
    const fromAddressTab = await updateCompany(
      request("PUT", "/api/organizations/me", {
        ...companyData,
        addresses: editedAddresses,
      }),
    );
    expect(fromAddressTab.status).toBe(200);

    const fromStaleTab = await updateCompany(
      request("PUT", "/api/organizations/me", {
        ...companyData,
        phone: "11999990000",
      }),
    );
    expect(fromStaleTab.status).toBe(200);
    expect(
      await (await getCompany(request("GET", "/api/organizations/me"))).json(),
    ).toMatchObject({
      company: { phone: "11999990000" },
      addresses: [{ label: "Depósito atualizado" }],
    });
  });

  it("RLS filtra consultas sem WHERE e bloqueia gravações em outro tenant", async () => {
    const first = (await getSession(tokenA))!;
    const second = (await getSession(tokenB))!;
    expect(first.organizationId).not.toBe(second.organizationId);

    await withTenant(first, "company:write", async (tx) => {
      const [role] = await tx.execute(
        sql`SELECT rolname, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`,
      );
      expect(role).toEqual({
        rolname: "supplyhub_tenant",
        rolbypassrls: false,
        rolsuper: false,
      });
      expect(
        await tx.select({ id: organizations.id }).from(organizations),
      ).toEqual([{ id: first.organizationId }]);
      expect(
        await tx.select({ userId: memberships.userId }).from(memberships),
      ).toEqual([{ userId: first.userId }]);
      expect(
        (await tx.select().from(organizationAddresses)).map(
          (row) => row.organizationId,
        ),
      ).toEqual([first.organizationId]);
      const coverage = await tx.select().from(supplierCoverageAreas);
      expect(coverage).toHaveLength(4);
      expect(
        coverage.every((row) => row.organizationId === first.organizationId),
      ).toBe(true);

      expect(
        await tx
          .update(organizations)
          .set({ legalName: "Outra empresa" })
          .where(eq(organizations.id, second.organizationId))
          .returning(),
      ).toEqual([]);
      expect(
        await tx
          .delete(supplierCoverageAreas)
          .where(
            eq(supplierCoverageAreas.organizationId, second.organizationId),
          )
          .returning(),
      ).toEqual([]);
    });
    await expect(
      withTenant(first, "company:write", (tx) =>
        tx
          .insert(supplierCoverageAreas)
          .values({ organizationId: second.organizationId, type: "BRASIL" }),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });

    await getDb().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE supplyhub_tenant`);
      expect(await tx.select().from(organizations)).toEqual([]);
      expect(await tx.select().from(supplierCoverageAreas)).toEqual([]);
    });
    cookie.value = tokenB;
    expect(
      await (await getCompany(request("GET", "/api/organizations/me"))).json(),
    ).toMatchObject({
      company: { legalName: "Empresa B" },
      coverage: expect.any(Array),
    });
    await expect(
      withTenant(
        { ...first, organizationId: second.organizationId },
        "company:read",
        async () => null,
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("aplica uma mudança de papel à sessão existente e reforça o RBAC com RLS", async () => {
    const identity = (await getSession(tokenA))!;
    const db = getDb();
    cookie.value = tokenA;
    await db
      .update(memberships)
      .set({ role: "VIEWER" })
      .where(eq(memberships.userId, identity.userId));
    try {
      expect(
        await (
          await getCompany(request("GET", "/api/organizations/me"))
        ).json(),
      ).toMatchObject({
        canEdit: false,
      });
      expect(
        (
          await updateCompany(
            request("PUT", "/api/organizations/me", profile(companyA)),
          )
        ).status,
      ).toBe(403);
      await withTenant(identity, "company:read", async (tx) => {
        expect(
          await tx
            .update(organizations)
            .set({ legalName: "Tentativa" })
            .returning(),
        ).toEqual([]);
      });
      await expect(
        withTenant(identity, "company:read", (tx) =>
          tx.insert(supplierCoverageAreas).values({
            organizationId: identity.organizationId,
            type: "BRASIL",
          }),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    } finally {
      await db
        .update(memberships)
        .set({ role: "OWNER" })
        .where(eq(memberships.userId, identity.userId));
    }
  });

  it("limita tentativas e invalida sessões na rotação, logout e expiração", async () => {
    const credentials = { email: companyA.email, password: companyA.password };
    const loginRequest = (ip: string, password = credentials.password) =>
      request("POST", "/api/auth/login", { ...credentials, password }, origin, {
        "X-Forwarded-For": ip,
      });
    const attacker = "192.0.2.10";
    const owner = "192.0.2.20";
    cookie.value = tokenA;
    expect((await login(loginRequest(attacker, "errada"))).status).toBe(401);
    const [attempt] = await getDb().select().from(authLoginAttempts);
    const resetsAt = new Date(Date.now() + 45_000);
    await getDb()
      .update(authLoginAttempts)
      .set({ attempts: 10, resetsAt })
      .where(eq(authLoginAttempts.email, attempt.email));
    const blocked = await login(loginRequest(attacker));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("X-RateLimit-Limit")).toBe("10");
    expect(blocked.headers.get("X-RateLimit-Remaining")).toBe("0");
    const reset = String(Math.ceil(resetsAt.getTime() / 1000));
    expect(blocked.headers.get("X-RateLimit-Reset")).toBe(reset);
    const retry = Number(blocked.headers.get("Retry-After"));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(45);
    const response = await login(loginRequest(owner));
    expect(response.status, await response.clone().text()).toBe(200);
    const newToken = readToken(response);
    expect(newToken).not.toBe(tokenA);
    expect(await getSession(tokenA)).toBeNull();
    const blockedAgain = await login(loginRequest(attacker));
    expect(blockedAgain.status).toBe(429);
    expect(blockedAgain.headers.get("X-RateLimit-Reset")).toBe(reset);
    expect(Number(blockedAgain.headers.get("Retry-After"))).toBeLessThanOrEqual(
      retry,
    );
    await getDb()
      .update(authLoginAttempts)
      .set({ resetsAt: new Date(0) })
      .where(eq(authLoginAttempts.email, attempt.email));
    expect((await login(loginRequest(attacker, "errada"))).status).toBe(401);

    cookie.value = newToken;
    const logoutResponse = await logout(request("POST", "/api/auth/logout"));
    expect(logoutResponse.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await getSession(newToken)).toBeNull();
    expect(await getSession(tokenB)).not.toBeNull();
    const membership = (await getSession(tokenB))!;
    await getDb()
      .update(authSessions)
      .set({ expiresAt: new Date(0) })
      .where(
        inArray(
          authSessions.membershipId,
          getDb()
            .select({ id: memberships.id })
            .from(memberships)
            .where(eq(memberships.userId, membership.userId)),
        ),
      );
    expect(await getSession(tokenB)).toBeNull();
  }, 15_000);
});
