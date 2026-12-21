import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { PATCH as moderateRoute } from "@/app/api/admin/organizations/[id]/route";
import { PATCH as updateOfferRoute } from "@/app/api/offers/[id]/route";
import { POST as createOfferRoute } from "@/app/api/offers/route";
import { GET as listRfqsRoute } from "@/app/api/rfqs/route";
import { getDb } from "@/db";
import { auditLogs, organizations } from "@/db/schema";
import {
  AUDIT_SCHEMA_VERSION,
  CORRELATION_ID_HEADER,
  purgeExpiredAuditLogs,
  recordAuditEvent,
} from "@/modules/audit";
import { registerCompany } from "@/modules/auth-orgs/auth";
import { SUSPENDED_ORGANIZATION_MESSAGE } from "@/modules/auth-orgs/errors";
import {
  getSession,
  getSessionStatus,
  sessionCookie,
} from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  createTestDatabase,
  managementUrl,
  promoteToPlatformAdmin,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === sessionCookie && cookie.value
        ? { value: cookie.value }
        : undefined,
  }),
}));

const databaseUrl = managementUrl;

function authedRequest(
  path: string,
  method: "GET" | "POST" | "PATCH",
  body?: unknown,
  correlationId?: string,
) {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: {
      Origin: "http://localhost:3000",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(correlationId ? { [CORRELATION_ID_HEADER]: correlationId } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe.skipIf(!databaseUrl)(
  "sessão ativa após suspensão (#86) e auditoria versionada (#71)",
  () => {
    let admin: { token: string; userId: string; organizationId: string };
    let buyer: {
      token: string;
      userId: string;
      organizationId: string;
      email: string;
      password: string;
    };
    let supplier: {
      token: string;
      userId: string;
      organizationId: string;
      email: string;
      password: string;
    };

    let cleanup: (() => Promise<void>) | undefined;

    beforeAll(async () => {
      cleanup = await createTestDatabase("suspended_audit");
      const db = getDb();

      const register = async (
        kind: "BUYER" | "SUPPLIER",
        cnpj: string,
        email: string,
        password: string,
        name: string,
      ) => {
        const token = await registerCompany({
          kind,
          legalName: `${name} Ltda`,
          cnpj,
          cep: "01001000",
          state: "SP",
          city: "São Paulo",
          addressLine: "Rua Teste, 100",
          name,
          email,
          password,
        });
        const identity = (await getSession(token))!;
        await db
          .update(organizations)
          .set({ status: "ACTIVE" })
          .where(eq(organizations.id, identity.organizationId));
        return { token, email, password, ...identity };
      };

      admin = await register(
        "BUYER",
        "11222333000181",
        "admin-audit@supplyhub.test",
        "AdminSenha123!",
        "Admin Audit",
      );
      await promoteToPlatformAdmin(admin.userId);

      buyer = await register(
        "BUYER",
        "11444777000161",
        "comprador-susp@supplyhub.test",
        "BuyerSenha123!",
        "Comprador Teste",
      );
      supplier = await register(
        "SUPPLIER",
        "27865757000102",
        "fornecedor-susp@supplyhub.test",
        "SupplierSenha123!",
        "Fornecedor Teste",
      );
    });

    afterAll(async () => {
      await cleanup?.();
    });

    it("bloqueia comprador já logado imediatamente após suspensão e restaura acesso após reativação", async () => {
      // Antes da suspensão: sessão ativa acessa rotas protegidas normalmente
      cookie.value = buyer.token;
      const beforeRes = await listRfqsRoute(
        authedRequest("/api/rfqs", "GET", undefined, "corr-buyer-before"),
      );
      expect(beforeRes.status).toBe(200);
      expect(beforeRes.headers.get(CORRELATION_ID_HEADER)).toBe(
        "corr-buyer-before",
      );

      // Admin suspende empresa compradora com correlation ID
      cookie.value = admin.token;
      const suspendRes = await moderateRoute(
        authedRequest(
          `/api/admin/organizations/${buyer.organizationId}`,
          "PATCH",
          { status: "SUSPENDED", reason: "Inadimplência grave" },
          "corr-suspend-buyer",
        ),
        { params: Promise.resolve({ id: buyer.organizationId }) },
      );
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.headers.get(CORRELATION_ID_HEADER)).toBe(
        "corr-suspend-buyer",
      );

      // Na próxima requisição do comprador já logado: bloqueado com 403 e mensagem clara
      cookie.value = buyer.token;
      const blockedRes = await listRfqsRoute(
        authedRequest("/api/rfqs", "GET", undefined, "corr-buyer-blocked"),
      );
      expect(blockedRes.status).toBe(403);
      expect(await blockedRes.json()).toEqual({
        error: SUSPENDED_ORGANIZATION_MESSAGE,
        code: "ORGANIZATION_SUSPENDED",
      });
      expect(await getSessionStatus(buyer.token)).toMatchObject({
        status: "suspended",
      });

      // Tentativa de novo login enquanto suspensa retorna 403 claro e audita DENIED
      const suspendedLogin = await loginRoute(
        authedRequest(
          "/api/auth/login",
          "POST",
          { email: buyer.email, password: buyer.password },
          "corr-buyer-login-denied",
        ),
      );
      expect(suspendedLogin.status).toBe(403);
      expect(await suspendedLogin.json()).toEqual({
        error: SUSPENDED_ORGANIZATION_MESSAGE,
        code: "ORGANIZATION_SUSPENDED",
      });

      // Admin reativa empresa compradora sem exigir novo cadastro
      cookie.value = admin.token;
      const reactivateRes = await moderateRoute(
        authedRequest(
          `/api/admin/organizations/${buyer.organizationId}`,
          "PATCH",
          { status: "ACTIVE", reason: "Pendência regularizada" },
          "corr-reactivate-buyer",
        ),
        { params: Promise.resolve({ id: buyer.organizationId }) },
      );
      expect(reactivateRes.status).toBe(200);

      // Sessão antiga segue revogada (401), mas login com o mesmo cadastro volta a funcionar
      cookie.value = buyer.token;
      const oldSessionRes = await listRfqsRoute(
        authedRequest("/api/rfqs", "GET"),
      );
      expect(oldSessionRes.status).toBe(401);

      const reloginRes = await loginRoute(
        authedRequest(
          "/api/auth/login",
          "POST",
          { email: buyer.email, password: buyer.password },
          "corr-buyer-relogin",
        ),
      );
      expect(reloginRes.status).toBe(200);
      const setCookie = reloginRes.headers.get("set-cookie") ?? "";
      const newToken = setCookie.match(/supplyhub_session=([^;]+)/)?.[1];
      expect(newToken).toBeTruthy();

      cookie.value = newToken;
      const afterReactivation = await listRfqsRoute(
        authedRequest("/api/rfqs", "GET"),
      );
      expect(afterReactivation.status).toBe(200);

      // Verifica trilha de auditoria versionada para suspensão, bloqueio e reativação
      const logs = await getDb()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, buyer.organizationId));
      expect(logs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            schemaVersion: AUDIT_SCHEMA_VERSION,
            action: "organization.suspended",
            outcome: "SUCCESS",
            source: "ADMIN",
            correlationId: "corr-suspend-buyer",
          }),
          expect.objectContaining({
            schemaVersion: AUDIT_SCHEMA_VERSION,
            action: "auth.session.blocked",
            outcome: "DENIED",
            source: "AUTH",
            correlationId: "corr-buyer-blocked",
          }),
          expect.objectContaining({
            schemaVersion: AUDIT_SCHEMA_VERSION,
            action: "auth.login",
            outcome: "DENIED",
            source: "AUTH",
            correlationId: "corr-buyer-login-denied",
          }),
          expect.objectContaining({
            schemaVersion: AUDIT_SCHEMA_VERSION,
            action: "organization.reactivated",
            outcome: "SUCCESS",
            source: "ADMIN",
            correlationId: "corr-reactivate-buyer",
          }),
        ]),
      );
    });

    it("bloqueia fornecedor já logado em ação protegida após suspensão e libera após reativação", async () => {
      cookie.value = admin.token;
      const suspendRes = await moderateRoute(
        authedRequest(
          `/api/admin/organizations/${supplier.organizationId}`,
          "PATCH",
          {
            status: "SUSPENDED",
            reason:
              "Documentação expirada; contato qa.fornecedor@exemplo.test senha=SenhaSecreta99!",
          },
          "corr-suspend-supplier",
        ),
        { params: Promise.resolve({ id: supplier.organizationId }) },
      );
      expect(suspendRes.status).toBe(200);

      // Motivo livre em audit_logs.metadata.reason não pode vazar e-mail nem senha
      const [suspendAudit] = await getDb()
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, supplier.organizationId),
            eq(auditLogs.action, "organization.suspended"),
            eq(auditLogs.correlationId, "corr-suspend-supplier"),
          ),
        );
      expect(suspendAudit).toBeDefined();
      const serializedReason = JSON.stringify(suspendAudit.metadata);
      expect(serializedReason).not.toContain("qa.fornecedor@exemplo.test");
      expect(serializedReason).not.toContain("SenhaSecreta99");
      expect(serializedReason).toContain("[REDACTED]");

      // Fornecedor com sessão ativa tenta criar oferta -> bloqueado imediatamente com 403 e x-correlation-id
      cookie.value = supplier.token;
      const blockedOffer = await createOfferRoute(
        authedRequest(
          "/api/offers",
          "POST",
          { title: "Cimento CP II" },
          "corr-supplier-blocked",
        ),
      );
      expect(blockedOffer.status).toBe(403);
      expect(blockedOffer.headers.get(CORRELATION_ID_HEADER)).toBe(
        "corr-supplier-blocked",
      );
      expect(await blockedOffer.json()).toEqual({
        error: {
          code: "ORGANIZATION_SUSPENDED",
          message: SUSPENDED_ORGANIZATION_MESSAGE,
        },
      });

      // PATCH /api/offers/:id sem x-correlation-id de entrada gera header e grava o mesmo correlation_id no audit_logs
      const blockedPatchOffer = await updateOfferRoute(
        authedRequest(
          "/api/offers/00000000-0000-4000-8000-000000000001",
          "PATCH",
          { title: "Cimento CP III" },
        ),
        {
          params: Promise.resolve({
            id: "00000000-0000-4000-8000-000000000001",
          }),
        },
      );
      expect(blockedPatchOffer.status).toBe(403);
      const patchCorrelationId = blockedPatchOffer.headers.get(
        CORRELATION_ID_HEADER,
      );
      expect(patchCorrelationId).toBeTruthy();
      expect(await blockedPatchOffer.json()).toEqual({
        error: {
          code: "ORGANIZATION_SUSPENDED",
          message: SUSPENDED_ORGANIZATION_MESSAGE,
        },
      });
      const [patchBlockedAudit] = await getDb()
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, supplier.organizationId),
            eq(auditLogs.action, "auth.session.blocked"),
            eq(auditLogs.correlationId, patchCorrelationId!),
          ),
        );
      expect(patchBlockedAudit).toBeDefined();
      expect(patchBlockedAudit.outcome).toBe("DENIED");

      // Reativação permite novo login sem novo cadastro
      cookie.value = admin.token;
      const reactivateRes = await moderateRoute(
        authedRequest(
          `/api/admin/organizations/${supplier.organizationId}`,
          "PATCH",
          { status: "ACTIVE" },
          "corr-reactivate-supplier",
        ),
        { params: Promise.resolve({ id: supplier.organizationId }) },
      );
      expect(reactivateRes.status).toBe(200);

      const relogin = await loginRoute(
        authedRequest("/api/auth/login", "POST", {
          email: supplier.email,
          password: supplier.password,
        }),
      );
      expect(relogin.status).toBe(200);
    });

    it("garante imutabilidade, isolamento contra usuário comum, retenção e sanitização da auditoria", async () => {
      const db = getDb();

      // Tenta gravar dados sensíveis no metadata: devem ser removidos antes de persistir
      await recordAuditEvent(db, {
        organizationId: buyer.organizationId,
        actorUserId: buyer.userId,
        action: "test.sanitization",
        entityType: "document",
        entityId: buyer.organizationId,
        outcome: "SUCCESS",
        source: "API",
        correlationId: "corr-sanitize-check",
        metadata: {
          status: "UPLOADED",
          password: "PlaintextPassword123!",
          token: "secret-magic-token-123456",
          documentContent: "Conteúdo sigiloso completo do PDF",
          email: "privado@empresa.com.br",
        },
      });

      const [sanitizedRow] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "test.sanitization"),
            eq(auditLogs.correlationId, "corr-sanitize-check"),
          ),
        );
      expect(sanitizedRow).toBeDefined();
      expect(sanitizedRow.schemaVersion).toBe(AUDIT_SCHEMA_VERSION);
      expect(sanitizedRow.metadata).toEqual({ status: "UPLOADED" });
      expect(sanitizedRow.retainUntil.getTime()).toBeGreaterThan(Date.now());

      // Usuário comum (role supplyhub_tenant) não pode ler nem alterar audit_logs
      await expect(
        withTenant(
          { organizationId: buyer.organizationId, userId: buyer.userId },
          "company:read",
          (tx) => tx.select({ id: auditLogs.id }).from(auditLogs).limit(1),
        ),
      ).rejects.toThrow();

      // Mesmo com role privilegiada, UPDATE e DELETE antes da retenção são bloqueados por trigger
      const updateError = await db
        .update(auditLogs)
        .set({ action: "tampered" })
        .where(eq(auditLogs.id, sanitizedRow.id))
        .then(
          () => null,
          (error: Error & { cause?: { message?: string } }) =>
            `${error.message} ${error.cause?.message ?? ""}`,
        );
      expect(updateError).toMatch(/imutáveis/i);

      const deleteError = await db
        .delete(auditLogs)
        .where(eq(auditLogs.id, sanitizedRow.id))
        .then(
          () => null,
          (error: Error & { cause?: { message?: string } }) =>
            `${error.message} ${error.cause?.message ?? ""}`,
        );
      expect(deleteError).toMatch(/retenção/i);

      // Expurgo autorizado remove apenas registros com retain_until vencido
      const expiredDate = new Date("2020-01-01T00:00:00.000Z");
      await db.insert(auditLogs).values({
        schemaVersion: AUDIT_SCHEMA_VERSION,
        organizationId: buyer.organizationId,
        actorUserId: buyer.userId,
        action: "test.expired_retention",
        entityType: "organization",
        entityId: buyer.organizationId,
        correlationId: "corr-expired-row",
        outcome: "SUCCESS",
        source: "SYSTEM",
        metadata: {},
        createdAt: expiredDate,
        retainUntil: expiredDate,
      });

      const purged = await purgeExpiredAuditLogs(db);
      expect(purged).toBeGreaterThanOrEqual(1);

      const [stillActive] = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(eq(auditLogs.id, sanitizedRow.id));
      expect(stillActive?.id).toBe(sanitizedRow.id);

      const [gone] = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(eq(auditLogs.correlationId, "corr-expired-row"));
      expect(gone).toBeUndefined();

      // Login falho registra FAILURE sem expor senha ou e-mail
      const badLogin = await loginRoute(
        authedRequest(
          "/api/auth/login",
          "POST",
          { email: buyer.email, password: "SenhaErrada999!" },
          "corr-bad-login",
        ),
      );
      expect(badLogin.status).toBe(401);

      const [failedLog] = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.correlationId, "corr-bad-login"));
      expect(failedLog).toMatchObject({
        schemaVersion: AUDIT_SCHEMA_VERSION,
        action: "auth.login",
        outcome: "FAILURE",
        source: "AUTH",
        metadata: { reason: "invalid_credentials" },
      });
      expect(JSON.stringify(failedLog.metadata)).not.toContain(
        "SenhaErrada999",
      );
      expect(JSON.stringify(failedLog.metadata)).not.toContain(buyer.email);

      // Garante que retain_until foi preenchido corretamente no banco
      const [counts] = await db.execute<{ missing: number }>(
        sql`SELECT count(*)::int AS missing FROM audit_logs WHERE retain_until IS NULL`,
      );
      expect(counts?.missing ?? 0).toBe(0);
    });
  },
);
