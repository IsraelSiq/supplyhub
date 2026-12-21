import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PATCH as moderate } from "@/app/api/admin/organizations/[id]/route";
import { getDb } from "@/db";
import {
  auditLogs,
  organizationDocuments,
  organizations,
  outboxEvents,
} from "@/db/schema";
import {
  getOperationalSnapshot,
  getPlanOverview,
  listOrganizationsForModeration,
} from "@/modules/admin";
import { adminGuard } from "@/app/admin/guard";
import { getSession } from "@/modules/auth-orgs/session";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  params,
  promoteToPlatformAdmin,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));
const redirect = vi.hoisted(() =>
  vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ redirect, unstable_rethrow: () => {} }));

describe.skipIf(!managementUrl)("painel /admin", () => {
  let drop: (() => Promise<void>) | undefined;
  let admin: Awaited<ReturnType<typeof registerCompany>>;
  let supplier: Awaited<ReturnType<typeof registerCompany>>;
  let buyer: Awaited<ReturnType<typeof registerCompany>>;

  beforeAll(async () => {
    drop = await createTestDatabase("supplyhub_admin");
    cookie.value = undefined;
    admin = await registerCompany(55555555, "BUYER");
    supplier = await registerCompany(66666666, "SUPPLIER");
    buyer = await registerCompany(77777777, "BUYER");
    await promoteToPlatformAdmin(admin.userId);
    await getDb()
      .insert(organizationDocuments)
      .values({ organizationId: supplier.organizationId, type: "ALVARA" });
    await getDb().insert(outboxEvents).values({
      type: "rfq.invite",
      aggregateType: "rfq",
      aggregateId: supplier.organizationId,
      payload: {},
      status: "FAILED",
      attempts: 3,
      lastError: "SMTP indisponível",
    });
  }, 60_000);

  afterAll(async () => {
    await drop?.();
  });

  const patch = (id: string, body: object, origin?: string) =>
    moderate(
      request("PATCH", `/api/admin/organizations/${id}`, body, origin),
      params(id),
    );

  it("protege as páginas e a moderação para administradores da plataforma", async () => {
    cookie.value = undefined;
    await expect(adminGuard()).rejects.toThrow("redirect:/login");
    expect(
      (await patch(supplier.organizationId, { status: "ACTIVE" })).status,
    ).toBe(401);

    cookie.value = buyer.token;
    expect(await adminGuard()).toHaveProperty("denied");
    expect(
      (await patch(supplier.organizationId, { status: "ACTIVE" })).status,
    ).toBe(403);

    cookie.value = admin.token;
    expect(await adminGuard()).toMatchObject({
      viewer: { isPlatformAdmin: true, organizationId: admin.organizationId },
    });
    expect(
      (
        await patch(
          supplier.organizationId,
          { status: "ACTIVE" },
          "https://evil.example",
        )
      ).status,
    ).toBe(403);
    const [org] = await getDb()
      .select({ status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, supplier.organizationId));
    expect(org.status).toBe("PENDING");
  });

  it("lista empresas com status de verificação e aprova com auditoria", async () => {
    const pending = await listOrganizationsForModeration(getDb(), {
      status: "PENDING",
    });
    expect(pending).toHaveLength(3);
    const supplierRow = pending.find(
      (row) => row.id === supplier.organizationId,
    )!;
    expect(supplierRow).toMatchObject({
      isSupplier: true,
      members: 1,
      documents: { PENDING: 1, APPROVED: 0 },
      verification: { label: "Aguardando moderação" },
    });
    const pages = [0, 1, 2].map((offset) =>
      listOrganizationsForModeration(getDb(), {
        status: "PENDING",
        limit: 1,
        offset,
      }),
    );
    expect((await Promise.all(pages)).flat().map((row) => row.id)).toEqual(
      pending.map((row) => row.id),
    );
    expect(
      await listOrganizationsForModeration(getDb(), {
        query: supplierRow.cnpj.slice(0, 6),
      }),
    ).toEqual([expect.objectContaining({ id: supplier.organizationId })]);

    cookie.value = admin.token;
    const approved = await patch(supplier.organizationId, {
      status: "ACTIVE",
    });
    expect(approved.status, await approved.clone().text()).toBe(200);
    expect(await approved.json()).toEqual({
      organization: {
        id: supplier.organizationId,
        status: "ACTIVE",
        changed: true,
      },
    });
    const [row] = await listOrganizationsForModeration(getDb(), {
      status: "ACTIVE",
    });
    expect(row.verification.label).toBe("Documentos em análise");

    const logs = await getDb()
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, supplier.organizationId),
          eq(auditLogs.action, "organization.approved"),
        ),
      );
    expect(logs).toEqual([
      expect.objectContaining({
        schemaVersion: 1,
        action: "organization.approved",
        actorUserId: admin.userId,
        outcome: "SUCCESS",
        source: "ADMIN",
        metadata: { from: "PENDING", to: "ACTIVE" },
      }),
    ]);
    expect(
      (await patch(supplier.organizationId, { status: "PENDING" })).status,
    ).toBe(400);
    expect(
      (
        await patch("00000000-0000-0000-0000-000000000000", {
          status: "ACTIVE",
        })
      ).status,
    ).toBe(404);
  });

  it("suspende revogando sessões e impede suspender a própria empresa", async () => {
    cookie.value = admin.token;
    expect(
      (await patch(admin.organizationId, { status: "SUSPENDED" })).status,
    ).toBe(409);
    expect(
      (
        await patch(admin.organizationId.toUpperCase(), {
          status: "SUSPENDED",
        })
      ).status,
    ).toBe(409);

    const suspended = await patch(buyer.organizationId, {
      status: "SUSPENDED",
      reason: "CNPJ inativo na Receita",
    });
    expect(suspended.status).toBe(200);
    expect(await getSession(buyer.token)).toBeNull();
    const [log] = await getDb()
      .select({
        metadata: auditLogs.metadata,
        outcome: auditLogs.outcome,
        source: auditLogs.source,
        schemaVersion: auditLogs.schemaVersion,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "organization.suspended"),
          eq(auditLogs.entityId, buyer.organizationId),
        ),
      );
    expect(log).toEqual({
      schemaVersion: 1,
      outcome: "SUCCESS",
      source: "ADMIN",
      metadata: {
        from: "PENDING",
        to: "SUSPENDED",
        reason: "CNPJ inativo na Receita",
      },
    });
  });

  it("resume o monitor operacional e a visão de planos", async () => {
    const snapshot = await getOperationalSnapshot(getDb());
    expect(snapshot.organizations).toMatchObject({
      total: 3,
      pending: 1,
      active: 1,
      suspended: 1,
      suppliers: 1,
      buyers: 2,
    });
    expect(snapshot.users).toBe(3);
    expect(snapshot.outbox.failed).toBe(1);
    expect(snapshot.failedEvents[0]).toMatchObject({
      type: "rfq.invite",
      lastError: "SMTP indisponível",
    });
    expect(
      snapshot.recentAudit
        .filter(
          (entry) => entry.source === "ADMIN" && entry.outcome === "SUCCESS",
        )
        .map((entry) => entry.action),
    ).toEqual(["organization.suspended", "organization.approved"]);

    const plans = await getPlanOverview(getDb());
    expect(
      Object.fromEntries(plans.plans.map((p) => [p.id, p.organizations])),
    ).toEqual({ BUYER_FREE: 1, SUPPLIER_FREE: 1, SUPPLIER_PRO: 0 });
    expect(plans.usage).toEqual([
      expect.objectContaining({
        organizationId: supplier.organizationId,
        quotesThisMonth: 0,
        limit: 10,
      }),
    ]);
  });

  it("revoga na reativação sessões gravadas durante a suspensão", async () => {
    const late = await addMember(
      buyer.organizationId,
      "VIEWER",
      "corrida@comprador.example",
    );
    expect(await getSession(late.token)).toBeNull();
    cookie.value = admin.token;
    expect(
      (await patch(buyer.organizationId, { status: "ACTIVE" })).status,
    ).toBe(200);
    expect(await getSession(late.token)).toBeNull();
  });
});
