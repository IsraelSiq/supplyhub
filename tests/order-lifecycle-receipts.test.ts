import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as downloadAttachment } from "@/app/api/orders/[id]/attachments/[attachmentId]/route";
import {
  GET as listAttachments,
  POST as uploadAttachment,
} from "@/app/api/orders/[id]/attachments/route";
import { PATCH as resolveDivergenceRoute } from "@/app/api/orders/[id]/divergences/[divergenceId]/route";
import { POST as reportDivergenceRoute } from "@/app/api/orders/[id]/divergences/route";
import { GET as listEventsRoute } from "@/app/api/orders/[id]/events/route";
import { GET as downloadNfeRoute } from "@/app/api/orders/[id]/reconciliation/documents/[documentId]/route";
import {
  GET as getFiscalRoute,
  PATCH as decideFiscalRoute,
  POST as importFiscalRoute,
} from "@/app/api/orders/[id]/reconciliation/route";
import {
  GET as listReceiptsRoute,
  POST as recordReceiptRoute,
} from "@/app/api/orders/[id]/receipts/route";
import { PATCH as patchOrderRoute } from "@/app/api/orders/[id]/route";
import { getDb } from "@/db";
import {
  auditLogs,
  organizations,
  outboxEvents,
  privateStorageObjects,
  purchaseOrderEvents,
  purchaseOrderFiscalDecisions,
  purchaseOrderFiscalDocuments,
  purchaseOrderItems,
  purchaseOrderReceipts,
  purchaseOrders,
  quotes,
  rfqInvites,
  rfqs,
} from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

async function createOrgMember(
  organizationId: string,
  role: "OWNER" | "ADMIN" | "BUYER_AGENT" | "SALES_AGENT" | "VIEWER",
) {
  const email = `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.test`;
  return addMember(organizationId, role, email);
}

async function seedOrder(
  buyerOrgId: string,
  buyerUserId: string,
  supplierOrgId: string,
  orderedQuantity = "10.000",
) {
  const rfqId = randomUUID();
  const inviteId = randomUUID();
  const quoteId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();

  await getDb().insert(rfqs).values({
    id: rfqId,
    buyerOrganizationId: buyerOrgId,
    createdByUserId: buyerUserId,
    title: "Compra de insumos",
    deliveryCep: "01001000",
    status: "CLOSED",
  });
  await getDb().insert(rfqInvites).values({
    id: inviteId,
    rfqId,
    supplierOrganizationId: supplierOrgId,
    status: "RESPONDED",
  });
  await getDb().insert(quotes).values({
    id: quoteId,
    rfqId,
    inviteId,
    supplierOrganizationId: supplierOrgId,
    status: "ACCEPTED",
  });
  await getDb()
    .insert(purchaseOrders)
    .values({
      id: orderId,
      rfqId,
      quoteId,
      buyerOrganizationId: buyerOrgId,
      supplierOrganizationId: supplierOrgId,
      status: "PENDING_CONFIRMATION",
      termsSnapshot: {
        buyerName: "Comprador Teste",
        supplierName: "Fornecedor Teste",
        title: "Compra de insumos",
        deliveryCep: "01001000",
        deliveryCity: "São Paulo",
        deliveryState: "SP",
        deliveryDays: 3,
        validUntil: "2027-01-01",
        freightType: "CIF",
        freightUnknown: false,
        minOrderCents: 0,
        freeFreightAboveCents: null,
        notes: null,
        paymentTerms: [],
      },
      subtotalCents: 10_000,
      freightCents: 0,
      totalCents: 10_000,
    });
  await getDb().insert(purchaseOrderItems).values({
    id: orderItemId,
    purchaseOrderId: orderId,
    descriptionSnapshot: "Luva nitrílica caixa c/ 100",
    quantity: orderedQuantity,
    packUnit: "CX",
    packQuantity: "100.000",
    unitPriceCents: 1_000,
    totalCents: 10_000,
  });
  await getDb().insert(purchaseOrderEvents).values({
    purchaseOrderId: orderId,
    actorOrganizationId: buyerOrgId,
    actorUserId: buyerUserId,
    fromStatus: null,
    toStatus: "PENDING_CONFIRMATION",
    idempotencyKey: "order-created",
  });

  return { orderId, orderItemId };
}

function pdfFile(name = "nota-fiscal.pdf", content = "%PDF-1.4\n%test\n") {
  return new File([Buffer.from(content)], name, { type: "application/pdf" });
}

describe.skipIf(!managementUrl)(
  "order lifecycle, private attachments, receipts and divergences",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let storageDir: string | undefined;
    let buyer: Awaited<ReturnType<typeof registerCompany>>;
    let supplier: Awaited<ReturnType<typeof registerCompany>>;
    let outsider: Awaited<ReturnType<typeof registerCompany>>;
    let buyerAgent: { userId: string; token: string };
    let buyerViewer: { userId: string; token: string };

    beforeAll(async () => {
      storageDir = await mkdtemp(join(tmpdir(), "supplyhub-order-att-"));
      vi.stubEnv("STORAGE_DRIVER", "local");
      vi.stubEnv("STORAGE_LOCAL_DIR", storageDir);
      drop = await createTestDatabase("supplyhub_order_lifecycle");
      buyer = await registerCompany(11111111, "BUYER");
      supplier = await registerCompany(22222222, "SUPPLIER");
      outsider = await registerCompany(33333333, "HYBRID");
      await getDb()
        .update(organizations)
        .set({ email: "comprador@example.test" })
        .where(eq(organizations.id, buyer.organizationId));
      await getDb()
        .update(organizations)
        .set({ email: "fornecedor@example.test" })
        .where(eq(organizations.id, supplier.organizationId));
      buyerAgent = await createOrgMember(buyer.organizationId, "BUYER_AGENT");
      buyerViewer = await createOrgMember(buyer.organizationId, "VIEWER");
      await resetRateLimitsForTests();
    });

    afterAll(async () => {
      vi.unstubAllEnvs();
      if (storageDir) {
        await rm(storageDir, { recursive: true, force: true });
      }
      await drop?.();
    });

    it("enforces order lifecycle transitions, cancellation policy, event replay idempotency and buyer/supplier isolation", async () => {
      const { orderId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
      );
      const ctx = { params: Promise.resolve({ id: orderId }) };

      // Invalid jump rejected
      cookie.value = supplier.token;
      const invalidJump = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "SHIPPED",
          side: "supplier",
        }),
        ctx,
      );
      expect(invalidJump.status).toBe(409);

      // Buyer cannot confirm order as supplier
      cookie.value = buyer.token;
      const wrongSide = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "CONFIRMED",
          side: "supplier",
        }),
        ctx,
      );
      expect(wrongSide.status).toBe(403);

      // Outsider cannot touch order
      cookie.value = outsider.token;
      const outsiderPatch = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "CONFIRMED",
          side: "supplier",
        }),
        ctx,
      );
      expect(outsiderPatch.status).toBe(404);

      // Idempotent confirmation replay
      cookie.value = supplier.token;
      const confirm1 = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "CONFIRMED",
          side: "supplier",
          idempotencyKey: "confirm-key-1",
        }),
        ctx,
      );
      expect(confirm1.status).toBe(200);
      const confirm1Body = await confirm1.json();
      expect(confirm1Body).toMatchObject({
        status: "CONFIRMED",
        replayed: false,
      });

      const confirm2 = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "CONFIRMED",
          side: "supplier",
          idempotencyKey: "confirm-key-1",
        }),
        ctx,
      );
      expect(confirm2.status).toBe(200);
      expect(await confirm2.json()).toMatchObject({
        status: "CONFIRMED",
        eventId: confirm1Body.eventId,
        replayed: true,
      });

      // Reusing same idempotency key for different status -> 409
      const keyConflict = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "INVOICED",
          side: "supplier",
          idempotencyKey: "confirm-key-1",
        }),
        ctx,
      );
      expect(keyConflict.status).toBe(409);

      // Advance to INVOICED then verify cancellation is blocked after invoicing
      const invoiced = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "INVOICED",
          side: "supplier",
        }),
        ctx,
      );
      expect(invoiced.status).toBe(200);

      cookie.value = buyer.token;
      const cancelAfterInvoice = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "CANCELLED",
          side: "buyer",
          reason: "Desistência tardia",
        }),
        ctx,
      );
      expect(cancelAfterInvoice.status).toBe(409);

      // Events timeline shows author, fromStatus, toStatus and does not duplicate replayed event
      const eventsRes = await listEventsRoute(
        request("GET", `/api/orders/${orderId}/events?side=buyer`),
        ctx,
      );
      expect(eventsRes.status).toBe(200);
      const { events } = await eventsRes.json();
      expect(events.map((e: { toStatus: string }) => e.toStatus)).toEqual([
        "PENDING_CONFIRMATION",
        "CONFIRMED",
        "INVOICED",
      ]);

      // Outbox notifications queued for counterparty
      const notifications = await getDb()
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.aggregateId, orderId));
      expect(notifications.map((n) => n.type)).toEqual(
        expect.arrayContaining(["ORDER_CONFIRMED", "ORDER_STATUS_UPDATED"]),
      );

      // Separate order: cancellation requires reason and works before invoicing
      const { orderId: cancelId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
      );
      const cancelCtx = { params: Promise.resolve({ id: cancelId }) };
      cookie.value = buyer.token;
      const missingReason = await patchOrderRoute(
        request("PATCH", `/api/orders/${cancelId}`, {
          status: "CANCELLED",
          side: "buyer",
        }),
        cancelCtx,
      );
      expect(missingReason.status).toBe(422);

      const cancelled = await patchOrderRoute(
        request("PATCH", `/api/orders/${cancelId}`, {
          status: "CANCELLED",
          side: "buyer",
          reason: "Pedido duplicado por engano",
        }),
        cancelCtx,
      );
      expect(cancelled.status).toBe(200);
      expect(await cancelled.json()).toMatchObject({ status: "CANCELLED" });
    });

    it("stores private attachments with binary signature, 10 MiB limit and per-order permissions", async () => {
      const { orderId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
      );
      const ctx = { params: Promise.resolve({ id: orderId }) };

      // Viewer cannot upload
      cookie.value = buyerViewer.token;
      const viewerForm = new FormData();
      viewerForm.append("file", pdfFile());
      viewerForm.append("side", "buyer");
      viewerForm.append("kind", "INVOICE");
      const viewerUpload = await uploadAttachment(
        new Request(`http://localhost:3000/api/orders/${orderId}/attachments`, {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
          body: viewerForm,
        }),
        ctx,
      );
      expect(viewerUpload.status).toBe(403);

      // Spoofed binary signature (.pdf with plain text) -> 415
      cookie.value = supplier.token;
      const badForm = new FormData();
      badForm.append("file", pdfFile("falso.pdf", "NOT A PDF FILE"));
      badForm.append("side", "supplier");
      badForm.append("kind", "INVOICE");
      const spoofed = await uploadAttachment(
        new Request(`http://localhost:3000/api/orders/${orderId}/attachments`, {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
          body: badForm,
        }),
        ctx,
      );
      expect(spoofed.status).toBe(415);

      // File > 10 MiB rejected -> 413
      const oversized = await uploadAttachment(
        new Request(
          `http://localhost:3000/api/orders/${orderId}/attachments?side=supplier&kind=INVOICE`,
          {
            method: "POST",
            headers: {
              origin: "http://localhost:3000",
              "x-attachment-name": "grande.pdf",
              "content-length": String(10 * 1024 * 1024 + 1),
            },
            body: new Uint8Array(16),
          },
        ),
        ctx,
      );
      expect(oversized.status).toBe(413);

      // Valid PDF upload
      const okForm = new FormData();
      okForm.append("file", pdfFile("nf-100.pdf"));
      okForm.append("side", "supplier");
      okForm.append("kind", "INVOICE");
      okForm.append("label", "NF-e 100");
      const uploaded = await uploadAttachment(
        new Request(`http://localhost:3000/api/orders/${orderId}/attachments`, {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
          body: okForm,
        }),
        ctx,
      );
      expect(uploaded.status).toBe(201);
      const attachment = await uploaded.json();
      expect(attachment).toMatchObject({
        kind: "INVOICE",
        mime: "application/pdf",
        scanStatus: "PENDING",
      });

      // Download blocked while PENDING
      cookie.value = buyer.token;
      const dlCtx = {
        params: Promise.resolve({ id: orderId, attachmentId: attachment.id }),
      };
      const pendingDl = await downloadAttachment(
        request(
          "GET",
          `/api/orders/${orderId}/attachments/${attachment.id}?side=buyer`,
        ),
        dlCtx,
      );
      expect(pendingDl.status).toBe(404);

      // Mark CLEAN -> buyer can download, outsider gets 404
      await getDb()
        .update(privateStorageObjects)
        .set({ scanStatus: "CLEAN" })
        .where(eq(privateStorageObjects.id, attachment.id));

      const buyerDl = await downloadAttachment(
        request(
          "GET",
          `/api/orders/${orderId}/attachments/${attachment.id}?side=buyer`,
        ),
        dlCtx,
      );
      expect(buyerDl.status).toBe(200);
      expect(buyerDl.headers.get("Cache-Control")).toContain("no-store");
      expect(buyerDl.headers.get("X-Content-Type-Options")).toBe("nosniff");

      cookie.value = outsider.token;
      const outsiderDl = await downloadAttachment(
        request(
          "GET",
          `/api/orders/${orderId}/attachments/${attachment.id}?side=buyer`,
        ),
        dlCtx,
      );
      expect(outsiderDl.status).toBe(404);

      cookie.value = buyer.token;
      const listed = await listAttachments(
        request("GET", `/api/orders/${orderId}/attachments?side=buyer`),
        ctx,
      );
      expect(listed.status).toBe(200);
      expect((await listed.json()).attachments).toHaveLength(1);
    });

    it("reconciles XML and attached invoices against immutable order and effective receipts, with audited decisions and tenant isolation", async () => {
      await resetRateLimitsForTests();
      const { orderId, orderItemId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
      );
      const foreign = await seedOrder(
        outsider.organizationId,
        outsider.userId,
        supplier.organizationId,
      );
      const ctx = { params: Promise.resolve({ id: orderId }) };
      const url = `/api/orders/${orderId}/reconciliation`;
      const storagePath = `/api/orders/${orderId}/attachments?side=supplier&kind=INVOICE`;
      const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${"1".repeat(44)}">
        <det nItem="1"><prod><xProd>Luva nitrílica caixa c/ 100</xProd><uCom>CX</uCom>
        <qCom>4.0000</qCom><vUnCom>10.0000000000</vUnCom><vProd>40.00</vProd></prod></det>
        <total><ICMSTot><vNF>40.00</vNF></ICMSTot></total></infNFe></NFe>`;
      function raw(path: string, content: string, name = "nota.xml") {
        return new Request(`http://localhost:3000${path}`, {
          method: "POST",
          headers: {
            Origin: "http://localhost:3000",
            "Content-Type": "application/xml",
            "X-Attachment-Name": name,
          },
          body: content,
        });
      }
      async function getReport() {
        const response = await getFiscalRoute(request("GET", url), ctx);
        expect(response.status).toBe(200);
        return response.json();
      }
      async function receipt(
        quantity: number,
        idempotencyKey: string,
        correction?: object,
      ) {
        const response = await recordReceiptRoute(
          request("POST", `/api/orders/${orderId}/receipts`, {
            location: "Doca 1",
            idempotencyKey,
            ...correction,
            items: [
              {
                purchaseOrderItemId: orderItemId,
                acceptedQuantity: quantity,
                rejectedQuantity: 0,
              },
            ],
          }),
          ctx,
        );
        expect(response.status).toBe(201);
        return response.json();
      }
      const decide = (
        revision: string,
        decision: string,
        reason = "Conferência documental revisada.",
      ) =>
        decideFiscalRoute(
          request("PATCH", url, { revision, decision, reason }),
          ctx,
        );

      cookie.value = undefined;
      expect((await getFiscalRoute(request("GET", url), ctx)).status).toBe(401);
      cookie.value = outsider.token;
      expect((await getFiscalRoute(request("GET", url), ctx)).status).toBe(404);
      expect((await importFiscalRoute(raw(url, xml), ctx)).status).toBe(404);
      cookie.value = buyerViewer.token;
      expect((await importFiscalRoute(raw(url, xml), ctx)).status).toBe(403);

      cookie.value = supplier.token;
      for (const status of ["CONFIRMED", "INVOICED", "SHIPPED"] as const) {
        expect(
          (
            await patchOrderRoute(
              request("PATCH", `/api/orders/${orderId}`, {
                status,
                side: "supplier",
              }),
              ctx,
            )
          ).status,
        ).toBe(200);
      }
      const supplierUrl = `${url}?side=supplier`;
      expect((await uploadAttachment(raw(storagePath, xml), ctx)).status).toBe(
        415,
      );
      expect(
        (await importFiscalRoute(raw(supplierUrl, xml, "nota.pdf"), ctx))
          .status,
      ).toBe(415);
      expect(
        (await importFiscalRoute(raw(supplierUrl, "<NFe>"), ctx)).status,
      ).toBe(422);
      expect(
        (await importFiscalRoute(raw(supplierUrl, "<!DOCTYPE NFe>" + xml), ctx))
          .status,
      ).toBe(422);
      expect(
        (
          await importFiscalRoute(
            raw(supplierUrl, " ".repeat(1024 * 1024 + 1)),
            ctx,
          )
        ).status,
      ).toBe(413);
      expect((await importFiscalRoute(raw(supplierUrl, xml), ctx)).status).toBe(
        201,
      );
      expect((await importFiscalRoute(raw(supplierUrl, xml), ctx)).status).toBe(
        409,
      );
      expect(
        (
          await decideFiscalRoute(
            request("PATCH", supplierUrl, {
              revision: "0".repeat(64),
              decision: "DIVERGENT",
              reason: "Tentativa do fornecedor.",
            }),
            ctx,
          )
        ).status,
      ).toBe(403);

      const form = new FormData();
      form.append("file", pdfFile());
      form.append("side", "supplier");
      form.append("kind", "INVOICE");
      const pdf = await uploadAttachment(
        new Request(`http://localhost:3000${storagePath}`, {
          method: "POST",
          headers: { Origin: "http://localhost:3000" },
          body: form,
        }),
        ctx,
      );
      expect(pdf.status).toBe(201);
      const { id: attachmentId } = await pdf.json();
      const link = () =>
        importFiscalRoute(
          request("POST", supplierUrl, {
            attachmentId,
            documentType: "OTHER",
            fields: {
              reference: "NF-2",
              total: "60.00",
              items: [
                {
                  line: "1",
                  description: "Luva nitrílica caixa c/ 100",
                  unit: "CX",
                  quantity: "6",
                  unitPrice: "10",
                  total: "60",
                },
              ],
            },
          }),
          ctx,
        );
      expect((await link()).status).toBe(404);

      cookie.value = buyer.token;
      const before = await getReport();
      expect(before.canResolve).toBe(true);
      await getDb()
        .update(privateStorageObjects)
        .set({ scanStatus: "CLEAN" })
        .where(eq(privateStorageObjects.id, attachmentId));
      const linkNfe = (reference: string) =>
        importFiscalRoute(
          request("POST", url, {
            attachmentId,
            documentType: "NFE",
            fields: {
              reference,
              total: "40",
              items: [
                {
                  line: "1",
                  description: "Luva nitrílica caixa c/ 100",
                  unit: "CX",
                  quantity: "4",
                  unitPrice: "10",
                  total: "40",
                },
              ],
            },
          }),
          ctx,
        );
      expect((await linkNfe("123")).status).toBe(400);
      expect((await linkNfe("1".repeat(44))).status).toBe(409);
      const xmlId = before.documents[0].id;
      const xmlPath = `${url}/documents/${xmlId}`;
      const xmlCtx = {
        params: Promise.resolve({ id: orderId, documentId: xmlId }),
      };
      const download = await downloadNfeRoute(request("GET", xmlPath), xmlCtx);
      expect(download.status).toBe(200);
      expect(download.headers.get("Content-Disposition")).toContain(
        "attachment",
      );
      expect(download.headers.get("Content-Security-Policy")).toContain(
        "sandbox",
      );
      expect(await download.text()).toBe(xml);
      expect((await decide(before.revision, "DIVERGENT")).status).toBe(409);

      cookie.value = outsider.token;
      expect(
        (await downloadNfeRoute(request("GET", xmlPath), xmlCtx)).status,
      ).toBe(404);
      cookie.value = supplier.token;
      expect(
        (
          await downloadNfeRoute(
            request(
              "GET",
              `/api/orders/${foreign.orderId}/reconciliation/documents/${xmlId}?side=supplier`,
            ),
            {
              params: Promise.resolve({
                id: foreign.orderId,
                documentId: xmlId,
              }),
            },
          )
        ).status,
      ).toBe(404);
      expect((await link()).status).toBe(201);
      expect((await link()).status).toBe(409);

      cookie.value = buyerAgent.token;
      const first = await receipt(6, "fiscal-partial");
      const partial = await getReport();
      expect(partial.comparison).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: "quantity",
            order: "10",
            receipt: "6",
            fiscal: "10",
            different: true,
          }),
          expect.objectContaining({
            field: "total",
            order: "100",
            receipt: "60",
            fiscal: "100",
            different: true,
          }),
        ]),
      );
      cookie.value = buyerViewer.token;
      expect((await getReport()).canDecide).toBe(false);
      expect((await decide(partial.revision, "DIVERGENT")).status).toBe(403);
      cookie.value = buyerAgent.token;
      expect((await decide(partial.revision, "DIVERGENT", " ")).status).toBe(
        400,
      );
      expect((await decide(partial.revision, "DIVERGENT")).status).toBe(201);
      expect((await decide(partial.revision, "RESOLVED")).status).toBe(403);

      cookie.value = buyer.token;
      await receipt(4, "fiscal-corrected", {
        correctsReceiptId: first.receipt.id,
        correctionReason: "Conferência da contagem na doca.",
      });
      await receipt(6, "fiscal-final");
      const full = await getReport();
      expect(full.receiptIds).toHaveLength(2);
      expect(full.receiptIds).not.toContain(first.receipt.id);
      expect(
        full.comparison.every((row: { different: boolean }) => !row.different),
      ).toBe(true);
      expect((await decide(partial.revision, "RESOLVED")).status).toBe(409);
      expect((await decide(full.revision, "RESOLVED")).status).toBe(201);
      const ordered = await getDb()
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.id, orderItemId));
      expect(ordered[0]).toMatchObject({
        quantity: "10.000",
        unitPriceCents: 1000,
        totalCents: 10000,
      });

      const decisions = await getDb()
        .select()
        .from(purchaseOrderFiscalDecisions)
        .where(eq(purchaseOrderFiscalDecisions.purchaseOrderId, orderId));
      expect(decisions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            decision: "DIVERGENT",
            actorUserId: buyerAgent.userId,
            comparison: partial.comparison,
          }),
          expect.objectContaining({
            decision: "RESOLVED",
            actorUserId: buyer.userId,
            comparison: full.comparison,
            reason: "Conferência documental revisada.",
          }),
        ]),
      );
      const audit = await getDb()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, "order.fiscal.reconciliation.decide"));
      expect(audit).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            actorUserId: buyer.userId,
            metadata: expect.objectContaining({
              decision: "RESOLVED",
              reason: "Conferência documental revisada.",
            }),
          }),
        ]),
      );
      for (const profile of [
        supplier,
        { ...buyerViewer, organizationId: buyer.organizationId },
        outsider,
      ]) {
        await withTenant(profile, "company:read", async (tx) => {
          const count =
            profile.organizationId === outsider.organizationId ? 0 : 2;
          expect(
            await tx.select().from(purchaseOrderFiscalDocuments),
          ).toHaveLength(count);
          expect(
            await tx.select().from(purchaseOrderFiscalDecisions),
          ).toHaveLength(count);
          expect(
            await tx
              .select({ id: privateStorageObjects.id })
              .from(privateStorageObjects)
              .where(
                eq(privateStorageObjects.entityType, "purchase_order_fiscal"),
              ),
          ).toHaveLength(0);
        });
      }
      await expect(
        withTenant(buyer, "company:read", (tx) =>
          tx
            .update(purchaseOrderFiscalDecisions)
            .set({ reason: "alteração direta" }),
        ),
      ).rejects.toThrow(/failed query/i);

      const foreignContext = {
        params: Promise.resolve({ id: foreign.orderId }),
      };
      const foreignUrl = `/api/orders/${foreign.orderId}/reconciliation`;
      cookie.value = supplier.token;
      for (const status of ["CONFIRMED", "INVOICED", "SHIPPED"] as const) {
        const transition = await patchOrderRoute(
          request("PATCH", `/api/orders/${foreign.orderId}`, {
            status,
            side: "supplier",
          }),
          foreignContext,
        );
        expect(transition.status).toBe(200);
      }
      const matchingXml = xml
        .replace("4.0000", "10.0000")
        .replaceAll("40.00", "100.00");
      expect(
        (
          await importFiscalRoute(
            raw(`${foreignUrl}?side=supplier`, matchingXml),
            foreignContext,
          )
        ).status,
      ).toBe(201);
      cookie.value = outsider.token;
      expect(
        (
          await recordReceiptRoute(
            request("POST", `/api/orders/${foreign.orderId}/receipts`, {
              location: "Doca 2",
              idempotencyKey: "fiscal-matching",
              items: [
                {
                  purchaseOrderItemId: foreign.orderItemId,
                  acceptedQuantity: 10,
                  rejectedQuantity: 0,
                },
              ],
            }),
            foreignContext,
          )
        ).status,
      ).toBe(201);
      const report = await (
        await getFiscalRoute(request("GET", foreignUrl), foreignContext)
      ).json();
      const confirmation = await decideFiscalRoute(
        request("PATCH", foreignUrl, {
          revision: report.revision,
          decision: "CONFIRMED",
          reason: "Documento e recebimento correspondem ao pedido.",
        }),
        foreignContext,
      );
      expect(confirmation.status).toBe(201);
    });

    it("accepts a fiscal attachment with 990 lines and bounds the larger JSON body", async () => {
      const { orderId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
      );
      const ctx = { params: Promise.resolve({ id: orderId }) };
      const root = `/api/orders/${orderId}`;
      cookie.value = buyer.token;
      const form = new FormData();
      form.append("file", pdfFile());
      form.append("side", "buyer");
      form.append("kind", "INVOICE");
      const attachment = await uploadAttachment(
        new Request(`http://localhost:3000${root}/attachments`, {
          method: "POST",
          headers: { Origin: "http://localhost:3000" },
          body: form,
        }),
        ctx,
      );
      expect(attachment.status).toBe(201);
      const { id: attachmentId } = await attachment.json();
      await getDb()
        .update(privateStorageObjects)
        .set({ scanStatus: "CLEAN" })
        .where(eq(privateStorageObjects.id, attachmentId));
      const accessKey = "9999".repeat(11);
      const input = {
        attachmentId,
        documentType: "NFE",
        fields: {
          reference: Array(11).fill("9999").join(" "),
          total: "990",
          items: Array.from({ length: 990 }, (_, index) => ({
            line: String(index + 1),
            description: "🎟".repeat(60),
            unit: "UN",
            quantity: "1",
            unitPrice: "1",
            total: "1",
          })),
        },
      };
      const path = `${root}/reconciliation`;
      expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(
        64 * 1024,
      );
      expect(
        (
          await importFiscalRoute(
            request("POST", path, {
              ...input,
              padding: " ".repeat(1024 * 1024),
            }),
            ctx,
          )
        ).status,
      ).toBe(413);
      expect(
        (await importFiscalRoute(request("POST", path, input), ctx)).status,
      ).toBe(201);
      const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${accessKey}">
        <det nItem="1"><prod><xProd>Item</xProd><uCom>UN</uCom>
        <qCom>1</qCom><vUnCom>990</vUnCom><vProd>990</vProd></prod></det>
        <total><ICMSTot><vNF>990</vNF></ICMSTot></total></infNFe></NFe>`;
      const duplicate = await importFiscalRoute(
        new Request(`http://localhost:3000${path}`, {
          method: "POST",
          headers: {
            Origin: "http://localhost:3000",
            "Content-Type": "application/xml",
            "X-Attachment-Name": "nota.xml",
          },
          body: xml,
        }),
        ctx,
      );
      expect(duplicate.status).toBe(409);
      expect(
        await getDb()
          .select()
          .from(purchaseOrderFiscalDocuments)
          .where(eq(purchaseOrderFiscalDocuments.purchaseOrderId, orderId)),
      ).toHaveLength(1);
    });

    it("handles partial receipts, idempotency, excess justification, damage divergences, authorized corrections and snapshot immutability", async () => {
      const { orderId, orderItemId } = await seedOrder(
        buyer.organizationId,
        buyer.userId,
        supplier.organizationId,
        "10.000",
      );
      const ctx = { params: Promise.resolve({ id: orderId }) };

      // Move order to SHIPPED
      cookie.value = supplier.token;
      for (const status of ["CONFIRMED", "INVOICED", "SHIPPED"] as const) {
        const res = await patchOrderRoute(
          request("PATCH", `/api/orders/${orderId}`, {
            status,
            side: "supplier",
          }),
          ctx,
        );
        expect(res.status).toBe(200);
      }

      // 1. Partial receipt with damaged units by BUYER_AGENT
      cookie.value = buyerAgent.token;
      const partialRes = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central - Doca 2",
          idempotencyKey: "receipt-1",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 6,
              rejectedQuantity: 2,
              rejectionReason: "DAMAGED",
              notes: "2 caixas amassadas no transporte",
            },
          ],
        }),
        ctx,
      );
      expect(partialRes.status).toBe(201);
      const partialBody = await partialRes.json();
      expect(partialBody.orderStatus).toBe("PARTIALLY_RECEIVED");
      expect(partialBody.divergences).toHaveLength(1);
      expect(partialBody.divergences[0]).toMatchObject({
        reason: "DAMAGED",
        quantity: "2.000",
        status: "OPEN",
      });

      // 2. Repeated receipt with same idempotencyKey is idempotent (200, replayed: true)
      const replayRes = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central - Doca 2",
          idempotencyKey: "receipt-1",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 6,
              rejectedQuantity: 2,
              rejectionReason: "DAMAGED",
            },
          ],
        }),
        ctx,
      );
      expect(replayRes.status).toBe(200);
      expect(await replayRes.json()).toMatchObject({
        replayed: true,
        receipt: { id: partialBody.receipt.id },
      });

      // 3. Excess quantity without justification -> 422
      const excessNoReason = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central",
          idempotencyKey: "receipt-excess-fail",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 6,
              rejectedQuantity: 0,
            },
          ],
        }),
        ctx,
      );
      expect(excessNoReason.status).toBe(422);

      // 4. Excess quantity WITH justification -> 201 + EXCESS divergence created
      const excessWithReason = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central",
          idempotencyKey: "receipt-2",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 5,
              rejectedQuantity: 0,
              excessJustification:
                "Fornecedor enviou 1 caixa extra bonificada com aprovação",
            },
          ],
        }),
        ctx,
      );
      expect(excessWithReason.status).toBe(201);
      const excessBody = await excessWithReason.json();
      expect(excessBody.divergences).toHaveLength(1);
      expect(excessBody.divergences[0]).toMatchObject({
        reason: "EXCESS",
        quantity: "1.000",
        status: "OPEN",
      });
      // Order stays open while divergences remain open
      expect(excessBody.orderStatus).toBe("PARTIALLY_RECEIVED");

      // 5. Authorized correction: BUYER_AGENT gets 403; buyer OWNER succeeds
      const agentCorrection = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central",
          idempotencyKey: "receipt-corr-agent",
          correctsReceiptId: excessBody.receipt.id,
          correctionReason: "Contagem revisada pela conferência",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 4,
              rejectedQuantity: 0,
            },
          ],
        }),
        ctx,
      );
      expect(agentCorrection.status).toBe(403);

      cookie.value = buyer.token;
      const ownerCorrection = await recordReceiptRoute(
        request("POST", `/api/orders/${orderId}/receipts`, {
          location: "Almoxarifado Central",
          idempotencyKey: "receipt-corr-owner",
          correctsReceiptId: excessBody.receipt.id,
          correctionReason: "Contagem revisada: foram 4 caixas aceitas",
          items: [
            {
              purchaseOrderItemId: orderItemId,
              acceptedQuantity: 4,
              rejectedQuantity: 0,
            },
          ],
        }),
        ctx,
      );
      expect(ownerCorrection.status).toBe(201);

      // Summary reflects 6 + 4 = 10 accepted (superseded receipt excluded)
      const summaryRes = await listReceiptsRoute(
        request("GET", `/api/orders/${orderId}/receipts?side=buyer`),
        ctx,
      );
      expect(summaryRes.status).toBe(200);
      const summaryBody = await summaryRes.json();
      expect(summaryBody.itemsSummary[0]).toMatchObject({
        orderedQuantity: "10.000",
        acceptedQuantity: "10.000",
        remainingQuantity: "0.000",
      });
      expect(
        summaryBody.receipts.find(
          (r: { id: string }) => r.id === excessBody.receipt.id,
        )?.superseded,
      ).toBe(true);

      // 6. Standalone divergence + resolution RBAC
      cookie.value = buyerAgent.token;
      const standaloneDiv = await reportDivergenceRoute(
        request("POST", `/api/orders/${orderId}/divergences`, {
          purchaseOrderItemId: orderItemId,
          reason: "QUALITY_ISSUE",
          quantity: 1,
          description: "Lote com validade próxima ao vencimento",
        }),
        ctx,
      );
      expect(standaloneDiv.status).toBe(201);
      const divRecord = await standaloneDiv.json();

      // BUYER_AGENT cannot resolve divergence
      const agentResolve = await resolveDivergenceRoute(
        request("PATCH", `/api/orders/${orderId}/divergences/${divRecord.id}`, {
          status: "RESOLVED",
          resolutionNotes: "Tentativa sem permissão",
        }),
        {
          params: Promise.resolve({ id: orderId, divergenceId: divRecord.id }),
        },
      );
      expect(agentResolve.status).toBe(403);

      // Buyer OWNER resolves divergence
      cookie.value = buyer.token;
      const ownerResolve = await resolveDivergenceRoute(
        request("PATCH", `/api/orders/${orderId}/divergences/${divRecord.id}`, {
          status: "RESOLVED",
          resolutionNotes: "Fornecedor emitiu carta de crédito",
        }),
        {
          params: Promise.resolve({ id: orderId, divergenceId: divRecord.id }),
        },
      );
      expect(ownerResolve.status).toBe(200);
      expect(await ownerResolve.json()).toMatchObject({ status: "RESOLVED" });

      // 7. Explicit buyer finalization requires reason while other divergences are open
      const finalizeNoReason = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "DELIVERED",
          side: "buyer",
        }),
        ctx,
      );
      expect(finalizeNoReason.status).toBe(422);

      const finalizeWithReason = await patchOrderRoute(
        request("PATCH", `/api/orders/${orderId}`, {
          status: "DELIVERED",
          side: "buyer",
          reason: "Encerrado com acordo comercial sobre divergências",
        }),
        ctx,
      );
      expect(finalizeWithReason.status).toBe(200);
      expect(await finalizeWithReason.json()).toMatchObject({
        status: "DELIVERED",
      });

      // 8. Tenant isolation & immutability checks
      cookie.value = outsider.token;
      const outsiderRead = await listReceiptsRoute(
        request("GET", `/api/orders/${orderId}/receipts?side=buyer`),
        ctx,
      );
      expect(outsiderRead.status).toBe(404);

      // Snapshot and receipt history remain strictly immutable
      const [itemRow] = await getDb()
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.id, orderItemId));
      expect(itemRow.quantity).toBe("10.000");

      await expect(
        getDb()
          .update(purchaseOrderReceipts)
          .set({ location: "Alterado" })
          .where(
            and(
              eq(purchaseOrderReceipts.id, partialBody.receipt.id),
              eq(purchaseOrderReceipts.purchaseOrderId, orderId),
            ),
          ),
      ).rejects.toThrow();
    });
  },
);
