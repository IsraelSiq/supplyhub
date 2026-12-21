import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as adminListRequests } from "@/app/api/admin/lgpd/requests/route";
import { PATCH as adminUpdateRequest } from "@/app/api/admin/lgpd/requests/[id]/route";
import { GET as getPolicy } from "@/app/api/lgpd/policy/route";
import {
  GET as listRequests,
  POST as createRequest,
} from "@/app/api/lgpd/requests/route";
import { GET as getRequest } from "@/app/api/lgpd/requests/[id]/route";
import { POST as anonymizeRequest } from "@/app/api/lgpd/requests/[id]/anonymize/route";
import { GET as downloadExport } from "@/app/api/lgpd/requests/[id]/export/route";
import { getDb } from "@/db";
import {
  auditLogs,
  authCredentials,
  authLoginAttempts,
  lgpdRequests,
  memberships,
  organizationAddresses,
  organizations,
  privateStorageObjects,
  purchaseOrderItems,
  purchaseOrders,
  quotes,
  rfqInvites,
  rfqs,
  supplierPublicProfiles,
  users,
} from "@/db/schema";
import { getSessionStatus } from "@/modules/auth-orgs/session";
import { purgeExpiredLgpdExports } from "@/modules/lgpd";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  params,
  promoteToPlatformAdmin,
  registerCompany,
  request,
} from "../../../tests/support/postgres";

vi.mock("server-only", () => ({}));
const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.token }) }),
}));

describe.skipIf(!managementUrl)("LGPD lifecycle with PostgreSQL", () => {
  let cleanup: (() => Promise<void>) | undefined;
  let directory: string | undefined;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "supplyhub-lgpd-test-"));
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("STORAGE_LOCAL_DIR", directory);
    cleanup = await createTestDatabase("supplyhub_lgpd_test");
  });

  afterAll(async () => {
    await cleanup?.();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function seedPurchaseOrder(
    buyerOrganizationId: string,
    supplierOrganizationId: string,
    createdByUserId: string,
  ) {
    const db = getDb();
    const [rfq] = await db
      .insert(rfqs)
      .values({
        buyerOrganizationId,
        createdByUserId,
        title: "Cotação fiscal teste",
        deliveryCep: "01001000",
        status: "CLOSED",
      })
      .returning();
    const [invite] = await db
      .insert(rfqInvites)
      .values({
        rfqId: rfq.id,
        supplierOrganizationId,
        status: "RESPONDED",
      })
      .returning();
    const [quote] = await db
      .insert(quotes)
      .values({
        rfqId: rfq.id,
        inviteId: invite.id,
        supplierOrganizationId,
        status: "ACCEPTED",
      })
      .returning();
    const termsSnapshot = {
      freightType: "CIF",
      paymentMethod: "BOLETO_FATURADO",
      deliveryDays: 5,
      fiscalDocRef: "NF-2026-0001",
    };
    const [order] = await db
      .insert(purchaseOrders)
      .values({
        rfqId: rfq.id,
        quoteId: quote.id,
        buyerOrganizationId,
        supplierOrganizationId,
        status: "INVOICED",
        termsSnapshot,
        subtotalCents: 150000,
        freightCents: 5000,
        totalCents: 155000,
        invoiceFileKey: "fiscal/nf-2026-0001.pdf",
        boletoFileKey: "fiscal/boleto-2026-0001.pdf",
      })
      .returning();
    const [item] = await db
      .insert(purchaseOrderItems)
      .values({
        purchaseOrderId: order.id,
        descriptionSnapshot: "Luva nitrílica caixa c/ 100",
        quantity: "10.000",
        packUnit: "CX",
        packQuantity: "100.000",
        unitPriceCents: 15000,
        totalCents: 150000,
      })
      .returning();
    return { rfq, order, item };
  }

  it("exposes provisional retention policy and rejects unauthenticated requests", async () => {
    cookie.token = undefined;
    const policyRes = await getPolicy(request("GET", "/api/lgpd/policy"));
    expect(policyRes.status).toBe(200);
    expect(policyRes.headers.get("x-correlation-id")).toBeTruthy();
    const policyBody = await policyRes.json();
    expect(policyBody.policy).toMatchObject({
      provisional: true,
      auditRetentionDays: 365,
      fiscalRetentionDays: 1825,
      responseDeadlineDays: 15,
      exportRetentionDays: 15,
    });

    const listRes = await listRequests(request("GET", "/api/lgpd/requests"));
    expect(listRes.status).toBe(401);
  });

  it("creates authenticated tenant-safe exports in private storage and blocks cross-tenant/peer access", async () => {
    const buyer = await registerCompany(6801, "BUYER");
    const otherBuyer = await registerCompany(6802, "BUYER");
    const viewerMember = await addMember(
      buyer.organizationId,
      "VIEWER",
      "viewer6801@example.com",
    );
    const peerMember = await addMember(
      buyer.organizationId,
      "BUYER_AGENT",
      "peer6801@example.com",
    );

    // Non-manager cannot open ORGANIZATION scope request
    cookie.token = viewerMember.token;
    const deniedOrgReq = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "EXPORT",
        scope: "ORGANIZATION",
      }),
    );
    expect(deniedOrgReq.status).toBe(403);

    // Non-manager CAN export their own USER data
    const userExportRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "EXPORT",
        scope: "USER",
        reason: "Portabilidade pessoal",
      }),
    );
    expect(userExportRes.status).toBe(201);
    const { request: userReq } = await userExportRes.json();
    expect(userReq.status).toBe("COMPLETED");
    expect(userReq.exportAvailable).toBe(true);
    expect(userReq.exportDownloadUrl).toBe(
      `/api/lgpd/requests/${userReq.id}/export`,
    );

    // Stored in private_storage_objects with CLEAN scan and opaque key
    const [storedRow] = await getDb()
      .select()
      .from(privateStorageObjects)
      .where(eq(privateStorageObjects.entityId, userReq.id));
    expect(storedRow).toMatchObject({
      organizationId: buyer.organizationId,
      entityType: "lgpd_export",
      mime: "application/json",
      scanStatus: "CLEAN",
    });

    // Owner of the USER export downloads it cleanly
    const downloadRes = await downloadExport(
      request("GET", `/api/lgpd/requests/${userReq.id}/export`),
      params(userReq.id),
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("content-type")).toBe("application/json");
    expect(downloadRes.headers.get("cache-control")).toBe("private, no-store");
    expect(downloadRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(downloadRes.headers.get("x-correlation-id")).toBeTruthy();

    const exportedUserJson = await downloadRes.json();
    expect(exportedUserJson.scope).toBe("USER");
    expect(exportedUserJson.subject.user.id).toBe(viewerMember.userId);
    expect(exportedUserJson.subject.user.email).toBe("viewer6801@example.com");
    const serialized = JSON.stringify(exportedUserJson);
    expect(serialized).not.toContain("peer6801@example.com");
    expect(serialized).not.toContain("empresa6802@example.com");
    expect(serialized).not.toContain("passwordHash");

    // Another non-manager in the same org CANNOT read or download viewer's USER export
    cookie.token = peerMember.token;
    const peerGet = await getRequest(
      request("GET", `/api/lgpd/requests/${userReq.id}`),
      params(userReq.id),
    );
    expect(peerGet.status).toBe(404);
    const peerDownload = await downloadExport(
      request("GET", `/api/lgpd/requests/${userReq.id}/export`),
      params(userReq.id),
    );
    expect(peerDownload.status).toBe(404);

    // Different organization CANNOT read or download it (IDOR protection)
    cookie.token = otherBuyer.token;
    const crossTenantGet = await getRequest(
      request("GET", `/api/lgpd/requests/${userReq.id}`),
      params(userReq.id),
    );
    expect(crossTenantGet.status).toBe(404);
    const crossTenantDownload = await downloadExport(
      request("GET", `/api/lgpd/requests/${userReq.id}/export`),
      params(userReq.id),
    );
    expect(crossTenantDownload.status).toBe(404);

    // OWNER can export ORGANIZATION scope and sees only own tenant
    cookie.token = buyer.token;
    const orgExportRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "EXPORT",
        scope: "ORGANIZATION",
      }),
    );
    expect(orgExportRes.status).toBe(201);
    const { request: orgReq } = await orgExportRes.json();
    const orgDownload = await downloadExport(
      request("GET", `/api/lgpd/requests/${orgReq.id}/export`),
      params(orgReq.id),
    );
    expect(orgDownload.status).toBe(200);
    const orgJson = await orgDownload.json();
    expect(orgJson.scope).toBe("ORGANIZATION");
    expect(orgJson.subject.organization.id).toBe(buyer.organizationId);
    expect(JSON.stringify(orgJson)).not.toContain("empresa6802@example.com");

    // Verify Postgres RLS on lgpd_requests for supplyhub_tenant
    const tenantRows = await getDb().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE supplyhub_tenant`);
      await tx.execute(sql`
        SELECT set_config('supplyhub.organization_id', ${otherBuyer.organizationId}, true),
               set_config('supplyhub.user_id', ${otherBuyer.userId}, true)
      `);
      return tx.select({ id: lgpdRequests.id }).from(lgpdRequests);
    });
    expect(tenantRows.map((r) => r.id)).not.toContain(userReq.id);
    expect(tenantRows.map((r) => r.id)).not.toContain(orgReq.id);
  });

  it("hides organization requests in the API list and RLS after a downgrade to VIEWER", async () => {
    const owner = await registerCompany(6810, "BUYER");
    cookie.token = owner.token;
    async function createAccessRequest(scope: "USER" | "ORGANIZATION") {
      const res = await createRequest(
        request("POST", "/api/lgpd/requests", { type: "ACCESS", scope }),
      );
      expect(res.status, await res.clone().text()).toBe(201);
      const body = (await res.json()) as { request: { id: string } };
      return body.request.id;
    }
    const organizationRequest = await createAccessRequest("ORGANIZATION");
    const userRequest = await createAccessRequest("USER");

    await getDb()
      .update(memberships)
      .set({ role: "VIEWER" })
      .where(eq(memberships.userId, owner.userId));

    const res = await listRequests(request("GET", "/api/lgpd/requests"));
    expect(res.status).toBe(200);
    const { requests } = (await res.json()) as { requests: { id: string }[] };
    expect(requests.map(({ id }) => id)).toEqual([userRequest]);
    const detail = await getRequest(
      request("GET", `/api/lgpd/requests/${organizationRequest}`),
      params(organizationRequest),
    );
    expect(detail.status).toBe(404);

    const tenantRows = await getDb().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE supplyhub_tenant`);
      await tx.execute(sql`
        SELECT set_config('supplyhub.organization_id', ${owner.organizationId}, true),
               set_config('supplyhub.user_id', ${owner.userId}, true)
      `);
      return tx.select({ id: lgpdRequests.id }).from(lgpdRequests);
    });
    expect(tenantRows).toEqual([{ id: userRequest }]);
  });

  it("anonymizes user PII, revokes sessions/credentials, audits without PII, and preserves immutable orders", async () => {
    const buyer = await registerCompany(6803, "BUYER");
    const supplier = await registerCompany(6804, "SUPPLIER");
    const member = await addMember(
      buyer.organizationId,
      "BUYER_AGENT",
      "titular6803@example.com",
    );
    await getDb()
      .insert(authLoginAttempts)
      .values([
        {
          email: "titular6803@example.com",
          attempts: 2,
          resetsAt: new Date(Date.now() + 60_000),
        },
        {
          email: JSON.stringify(["titular6803@example.com", "203.0.113.10"]),
          attempts: 3,
          resetsAt: new Date(Date.now() + 60_000),
        },
      ]);
    const { order, item } = await seedPurchaseOrder(
      buyer.organizationId,
      supplier.organizationId,
      member.userId,
    );

    // Organization export generated BEFORE member anonymization includes order items
    cookie.token = buyer.token;
    const preAnonOrgExportRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "EXPORT",
        scope: "ORGANIZATION",
      }),
    );
    expect(preAnonOrgExportRes.status).toBe(201);
    const { request: preAnonOrgExport } = await preAnonOrgExportRes.json();
    const preAnonDownload = await downloadExport(
      request("GET", `/api/lgpd/requests/${preAnonOrgExport.id}/export`),
      params(preAnonOrgExport.id),
    );
    expect(preAnonDownload.status).toBe(200);
    const preAnonJson = await preAnonDownload.json();
    expect(preAnonJson.records.purchaseOrders[0].items).toEqual([
      expect.objectContaining({
        descriptionSnapshot: "Luva nitrílica caixa c/ 100",
        packUnit: "CX",
        unitPriceCents: 15000,
        totalCents: 150000,
      }),
    ]);

    // Sole active OWNER cannot self-anonymize with USER scope (would orphan org)
    const soleOwnerReqRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "ANONYMIZATION",
        scope: "USER",
      }),
    );
    const { request: soleOwnerReq } = await soleOwnerReqRes.json();
    const soleOwnerAnonRes = await anonymizeRequest(
      request("POST", `/api/lgpd/requests/${soleOwnerReq.id}/anonymize`, {
        confirm: true,
      }),
      params(soleOwnerReq.id),
    );
    expect(soleOwnerAnonRes.status).toBe(409);

    cookie.token = member.token;
    const reqRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "ANONYMIZATION",
        scope: "USER",
        reason: "Encerramento do meu cadastro",
      }),
    );
    expect(reqRes.status).toBe(201);
    const { request: anonReq } = await reqRes.json();
    expect(anonReq.status).toBe("OPEN");

    // Requires explicit confirm: true
    const rejectUnconfirmed = await anonymizeRequest(
      request("POST", `/api/lgpd/requests/${anonReq.id}/anonymize`, {
        confirm: false,
      }),
      params(anonReq.id),
    );
    expect(rejectUnconfirmed.status).toBe(400);

    const execRes = await anonymizeRequest(
      request("POST", `/api/lgpd/requests/${anonReq.id}/anonymize`, {
        confirm: true,
      }),
      params(anonReq.id),
    );
    expect(execRes.status).toBe(200);
    const { request: completed } = await execRes.json();
    expect(completed.status).toBe("COMPLETED");
    expect(completed.resolutionNote).toContain("preservados de forma imutável");

    // User PII cleared, credentials & login attempts removed, session revoked
    const [anonUser] = await getDb()
      .select()
      .from(users)
      .where(eq(users.id, member.userId));
    expect(anonUser.name).toBe("Titular anonimizado");
    expect(anonUser.email).toBe(
      `anonimizado+${member.userId}@anon.supplyhub.invalid`,
    );
    expect(anonUser.phone).toBeNull();
    expect(anonUser.anonymizedAt).not.toBeNull();

    const creds = await getDb()
      .select()
      .from(authCredentials)
      .where(eq(authCredentials.userId, member.userId));
    expect(creds).toHaveLength(0);

    const attempts = await getDb()
      .select()
      .from(authLoginAttempts)
      .where(
        sql`lower(${authLoginAttempts.email}) like '%titular6803@example.com%'`,
      );
    expect(attempts).toHaveLength(0);

    expect((await getSessionStatus(member.token)).status).toBe("revoked");

    // Pre-existing organization export containing member PII is invalidated on anonymization
    cookie.token = buyer.token;
    const postAnonDownload = await downloadExport(
      request("GET", `/api/lgpd/requests/${preAnonOrgExport.id}/export`),
      params(preAnonOrgExport.id),
    );
    expect(postAnonDownload.status).toBe(404);
    const remainingExportObjs = await getDb()
      .select()
      .from(privateStorageObjects)
      .where(eq(privateStorageObjects.entityId, preAnonOrgExport.id));
    expect(remainingExportObjs).toHaveLength(0);

    // Purchase order and items are 100% untouched
    const [preservedOrder] = await getDb()
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, order.id));
    expect(preservedOrder).toMatchObject({
      id: order.id,
      subtotalCents: 150000,
      totalCents: 155000,
      invoiceFileKey: "fiscal/nf-2026-0001.pdf",
      boletoFileKey: "fiscal/boleto-2026-0001.pdf",
      termsSnapshot: order.termsSnapshot,
    });
    const [preservedItem] = await getDb()
      .select()
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.id, item.id));
    expect(preservedItem.descriptionSnapshot).toBe(
      "Luva nitrílica caixa c/ 100",
    );

    // Versioned audit log recorded with zero PII
    const events = await getDb()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, anonReq.id));
    const anonAudit = events.find(
      (e) => e.action === "lgpd.anonymization.completed",
    );
    expect(anonAudit).toBeDefined();
    expect(anonAudit!.schemaVersion).toBe(1);
    expect(anonAudit!.correlationId).toBeTruthy();
    expect(JSON.stringify(anonAudit!.metadata)).not.toContain(
      "titular6803@example.com",
    );
  });

  it("anonymizes organizations while preserving fiscal identity and orders when within 5-year retention", async () => {
    const buyerWithOrders = await registerCompany(6805, "BUYER");
    const supplier = await registerCompany(6806, "SUPPLIER");
    const buyerWithoutOrders = await registerCompany(6807, "BUYER");

    const { order } = await seedPurchaseOrder(
      buyerWithOrders.organizationId,
      supplier.organizationId,
      buyerWithOrders.userId,
    );
    await getDb().insert(organizationAddresses).values({
      organizationId: buyerWithOrders.organizationId,
      label: "Filial Fiscal",
      cep: "01001000",
      state: "SP",
      city: "São Paulo",
      addressLine: "Rua Fiscal, 200",
    });

    const [beforeOrg] = await getDb()
      .select()
      .from(organizations)
      .where(eq(organizations.id, buyerWithOrders.organizationId));

    // Org WITH fiscal orders: preserves legalName, cnpj, and orders; clears mutable contacts and suspends
    cookie.token = buyerWithOrders.token;
    const req1Res = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "ANONYMIZATION",
        scope: "ORGANIZATION",
      }),
    );
    const { request: orgReq1 } = await req1Res.json();
    const anon1Res = await anonymizeRequest(
      request("POST", `/api/lgpd/requests/${orgReq1.id}/anonymize`, {
        confirm: true,
      }),
      params(orgReq1.id),
    );
    expect(anon1Res.status).toBe(200);

    const [afterOrg1] = await getDb()
      .select()
      .from(organizations)
      .where(eq(organizations.id, buyerWithOrders.organizationId));
    expect(afterOrg1.status).toBe("SUSPENDED");
    expect(afterOrg1.anonymizedAt).not.toBeNull();
    expect(afterOrg1.email).toBeNull();
    expect(afterOrg1.phone).toBeNull();
    expect(afterOrg1.whatsapp).toBeNull();
    expect(afterOrg1.addressLine).toBeNull();
    expect(afterOrg1.legalName).toBe(beforeOrg.legalName);
    expect(afterOrg1.cnpj).toBe(beforeOrg.cnpj);
    const remainingWithOrdersAddresses = await getDb()
      .select()
      .from(organizationAddresses)
      .where(
        eq(
          organizationAddresses.organizationId,
          buyerWithOrders.organizationId,
        ),
      );
    expect(remainingWithOrdersAddresses).toHaveLength(0);

    const [preservedOrder] = await getDb()
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, order.id));
    expect(preservedOrder.totalCents).toBe(155000);
    expect(preservedOrder.termsSnapshot).toEqual(order.termsSnapshot);

    // Org WITHOUT orders: anonymizes legalName and removes addresses/public profile too
    await getDb().insert(organizationAddresses).values({
      organizationId: buyerWithoutOrders.organizationId,
      label: "Matriz",
      cep: "01001000",
      state: "SP",
      city: "São Paulo",
      addressLine: "Rua Teste, 100",
    });
    await getDb()
      .insert(supplierPublicProfiles)
      .values({
        organizationId: buyerWithoutOrders.organizationId,
        slug: `anon-profile-${buyerWithoutOrders.organizationId.slice(0, 8)}`,
        displayName: "Contato comercial antigo",
        contactEmail: "contato.antigo@example.com",
        showContactEmail: true,
        published: true,
        reviewStatus: "APPROVED",
      });
    cookie.token = buyerWithoutOrders.token;
    const req2Res = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "ANONYMIZATION",
        scope: "ORGANIZATION",
      }),
    );
    const { request: orgReq2 } = await req2Res.json();
    const anon2Res = await anonymizeRequest(
      request("POST", `/api/lgpd/requests/${orgReq2.id}/anonymize`, {
        confirm: true,
      }),
      params(orgReq2.id),
    );
    expect(anon2Res.status).toBe(200);

    const [afterOrg2] = await getDb()
      .select()
      .from(organizations)
      .where(eq(organizations.id, buyerWithoutOrders.organizationId));
    expect(afterOrg2.legalName).toMatch(/^Organização anonimizada /);
    expect(afterOrg2.cnpj).toMatch(/^ANON[0-9a-f]{10}$/);
    expect(afterOrg2.status).toBe("SUSPENDED");

    const remainingAddresses = await getDb()
      .select()
      .from(organizationAddresses)
      .where(
        eq(
          organizationAddresses.organizationId,
          buyerWithoutOrders.organizationId,
        ),
      );
    expect(remainingAddresses).toHaveLength(0);
    const remainingPublicProfiles = await getDb()
      .select()
      .from(supplierPublicProfiles)
      .where(
        eq(
          supplierPublicProfiles.organizationId,
          buyerWithoutOrders.organizationId,
        ),
      );
    expect(remainingPublicProfiles).toHaveLength(0);
  });

  it("allows platform admins to track and update LGPD requests while blocking non-admins", async () => {
    const userOrg = await registerCompany(6808, "BUYER");
    const adminOrg = await registerCompany(6809, "BUYER");
    await promoteToPlatformAdmin(adminOrg.userId);

    cookie.token = userOrg.token;
    const createdRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "CORRECTION",
        scope: "USER",
        reason: "Corrigir telefone comercial",
      }),
    );
    const { request: correctionReq } = await createdRes.json();

    // Regular user cannot call admin endpoints
    const nonAdminList = await adminListRequests(
      request("GET", "/api/admin/lgpd/requests"),
    );
    expect(nonAdminList.status).toBe(403);

    // Platform admin can list and resolve
    cookie.token = adminOrg.token;
    const listRes = await adminListRequests(
      request("GET", "/api/admin/lgpd/requests"),
    );
    expect(listRes.status).toBe(200);
    const { requests: allRequests } = await listRes.json();
    expect(
      allRequests.some((r: { id: string }) => r.id === correctionReq.id),
    ).toBe(true);

    const patchRes = await adminUpdateRequest(
      request("PATCH", `/api/admin/lgpd/requests/${correctionReq.id}`, {
        status: "COMPLETED",
        resolutionNote: "Dados de contato revisados com o titular.",
      }),
      params(correctionReq.id),
    );
    expect(patchRes.status).toBe(200);
    const { request: updated } = await patchRes.json();
    expect(updated.status).toBe("COMPLETED");
    expect(updated.completedAt).toBeTruthy();

    // Admin cannot close ANONYMIZATION as COMPLETED via status-only PATCH
    cookie.token = userOrg.token;
    const anonOpenRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "ANONYMIZATION",
        scope: "USER",
      }),
    );
    const { request: anonOpenReq } = await anonOpenRes.json();

    // Also test expired export purge
    const expRes = await createRequest(
      request("POST", "/api/lgpd/requests", {
        type: "EXPORT",
        scope: "USER",
      }),
    );
    const { request: expReq } = await expRes.json();
    const past = new Date(Date.now() - 60_000);
    await getDb()
      .update(privateStorageObjects)
      .set({ retainUntil: past })
      .where(eq(privateStorageObjects.entityId, expReq.id));
    const purgedCount = await purgeExpiredLgpdExports();
    expect(purgedCount).toBeGreaterThanOrEqual(1);
    const afterPurge = await getDb()
      .select()
      .from(privateStorageObjects)
      .where(eq(privateStorageObjects.entityId, expReq.id));
    expect(afterPurge).toHaveLength(0);

    cookie.token = adminOrg.token;
    const blockedPatch = await adminUpdateRequest(
      request("PATCH", `/api/admin/lgpd/requests/${anonOpenReq.id}`, {
        status: "COMPLETED",
        resolutionNote: "Tentando concluir sem anonimizar.",
      }),
      params(anonOpenReq.id),
    );
    expect(blockedPatch.status).toBe(409);

    // Admin queue prioritizes OPEN requests ahead of COMPLETED and supports ?status=OPEN
    const openOnlyRes = await adminListRequests(
      request("GET", "/api/admin/lgpd/requests?status=OPEN"),
    );
    expect(openOnlyRes.status).toBe(200);
    const { requests: openOnly } = await openOnlyRes.json();
    expect(openOnly.every((r: { status: string }) => r.status === "OPEN")).toBe(
      true,
    );
    expect(openOnly.some((r: { id: string }) => r.id === anonOpenReq.id)).toBe(
      true,
    );
  });
});
