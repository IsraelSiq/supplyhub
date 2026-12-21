import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as register } from "@/app/api/auth/register/route";
import { GET as exportOffers } from "@/app/api/offers/export/route";
import { getDb } from "@/db";
import { routeRateLimitBuckets } from "@/db/schema";
import { RATE_LIMIT_POLICIES } from "@/modules/platform/rate-limit";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import { API_ROUTE_POLICIES } from "@/modules/platform/route-policy";
import {
  createTestDatabase,
  managementUrl,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

const methods = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

it("requires an authorization/rate-limit policy for every exported API method", () => {
  const root = resolve("src/app");
  const discovered = new Set<string>();
  for (const file of globSync("api/**/route.ts", { cwd: root })) {
    const route = "/" + file.slice(0, -"/route.ts".length);
    const source = readFileSync(resolve(root, file), "utf8");
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const exports = new Set<string>();
    for (const statement of ast.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      ) {
        for (const symbol of statement.exportClause.elements)
          exports.add(symbol.name.text);
      }
      if (
        !ts.canHaveModifiers(statement) ||
        !ts
          .getModifiers(statement)
          ?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)
      )
        continue;
      if (ts.isFunctionDeclaration(statement) && statement.name)
        exports.add(statement.name.text);
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name))
            exports.add(declaration.name.text);
        }
      }
    }
    const handlers = [...exports].filter((name) => methods.has(name));
    expect(handlers.length, route).toBeGreaterThan(0);
    for (const method of handlers) {
      const key = `${method} ${route}`;
      discovered.add(key);
      const policy = API_ROUTE_POLICIES[key];
      expect(policy, key).toBeDefined();
      if (policy?.rateLimit) {
        expect(source, key).toMatch(/\b(?:limitRoute|rateLimit)\s*\(/);
        expect(source, key).toContain(JSON.stringify(key));
      }
    }
  }
  expect([...discovered].sort()).toEqual(
    Object.keys(API_ROUTE_POLICIES).sort(),
  );
});

describe.skipIf(!managementUrl)(
  "sensitive API throttling in PostgreSQL",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let supplierA: Awaited<ReturnType<typeof registerCompany>>;
    let supplierB: Awaited<ReturnType<typeof registerCompany>>;

    beforeAll(async () => {
      drop = await createTestDatabase("supplyhub_rate_limits");
      supplierA = await registerCompany(12121212, "SUPPLIER");
      supplierB = await registerCompany(34343434, "SUPPLIER");
      await resetRateLimitsForTests();
    });

    afterAll(async () => {
      await drop?.();
    });

    it("returns standard headers and rate-limits only the tenant that exhausted its bucket", async () => {
      const route = "/api/offers/export";
      const { limit, windowSeconds } =
        RATE_LIMIT_POLICIES["GET /api/offers/export"];
      const run = () => exportOffers(request("GET", route));
      cookie.value = supplierA.token;
      const first = await run();
      expect(first.status).toBe(200);
      expect(first.headers.get("X-RateLimit-Limit")).toBe(String(limit));
      expect(first.headers.get("X-RateLimit-Remaining")).toBe(
        String(limit - 1),
      );
      const reset = Number(first.headers.get("X-RateLimit-Reset"));
      expect(reset - Math.floor(Date.now() / 1000)).toBeGreaterThan(0);
      expect(first.headers.get("Retry-After")).toBeNull();

      const parallel = await Promise.all(
        Array.from({ length: limit + 2 }, run),
      );
      expect(parallel.filter(({ status }) => status === 200)).toHaveLength(
        limit - 1,
      );
      const blocked = parallel.filter(({ status }) => status === 429);
      expect(blocked).toHaveLength(3);
      for (const response of blocked) {
        expect(response.headers.get("X-RateLimit-Remaining")).toBe("0");
        expect(response.headers.get("X-RateLimit-Reset")).toBe(String(reset));
        expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
        expect(Number(response.headers.get("Retry-After"))).toBeLessThanOrEqual(
          windowSeconds,
        );
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        await expect(response.json()).resolves.toMatchObject({
          code: "RATE_LIMITED",
        });
      }

      cookie.value = supplierB.token;
      const other = await run();
      expect(other.status).toBe(200);
      expect(other.headers.get("X-RateLimit-Remaining")).toBe(
        String(limit - 1),
      );
      cookie.value = undefined;
      const anonymous = await run();
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("X-RateLimit-Remaining")).toBe(
        String(limit - 1),
      );
      const persisted = await getDb().select().from(routeRateLimitBuckets);
      expect(persisted).toHaveLength(3);
    });

    it("charges invalid anonymous signup attempts and accepts new attempts after expiry", async () => {
      const path = "/api/auth/register";
      const { limit } = RATE_LIMIT_POLICIES["POST /api/auth/register"];
      const run = () => register(request("POST", path, {}));
      for (let i = 0; i < limit; i++) expect((await run()).status).toBe(400);
      expect((await run()).status).toBe(429);
      await getDb()
        .update(routeRateLimitBuckets)
        .set({ resetsAt: new Date(0) });
      const response = await run();
      expect(response.status).toBe(400);
      expect(response.headers.get("X-RateLimit-Remaining")).toBe(
        String(limit - 1),
      );
    });
  },
);
