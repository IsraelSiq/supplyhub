import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as getAdminOutbox } from "@/app/api/admin/outbox/route";
import { POST as requeueOutbox } from "@/app/api/admin/outbox/[id]/requeue/route";
import { getDb } from "@/db";
import {
  auditLogs,
  canonicalProducts,
  categories,
  organizations,
  outboxEvents,
  rfqInvites,
  segments,
  supplierCoverageAreas,
  supplierOffers,
} from "@/db/schema";
import {
  createDrizzleMagicTokenStore,
  createDrizzleOutboxStore,
  MagicTokenService,
  OutboxDispatcher,
  OutboxService,
  ResendDeliveryError,
} from "@/modules/notifications";
import { getOutboxMetrics } from "@/modules/observability";
import { readComparison } from "@/modules/orders/service";
import { listRfqs, sendRfq } from "@/modules/rfq/service";
import {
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

describe.skipIf(!managementUrl)(
  "worker confiável de outbox, observabilidade e visibilidade de falha na cotação",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let admin: Awaited<ReturnType<typeof registerCompany>>;
    let buyer: Awaited<ReturnType<typeof registerCompany>>;
    let otherBuyer: Awaited<ReturnType<typeof registerCompany>>;
    let supplier: Awaited<ReturnType<typeof registerCompany>>;
    let productId: string;

    beforeAll(async () => {
      process.env.NOTIFICATIONS_MAGIC_SECRET = randomBytes(32).toString("hex");
      process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

      drop = await createTestDatabase("supplyhub_outbox_worker");
      admin = await registerCompany(81111111, "BUYER");
      buyer = await registerCompany(82222222, "BUYER");
      otherBuyer = await registerCompany(83333333, "BUYER");
      supplier = await registerCompany(84444444, "SUPPLIER");
      await promoteToPlatformAdmin(admin.userId);

      const db = getDb();
      await db
        .update(organizations)
        .set({ status: "ACTIVE" })
        .where(eq(organizations.id, buyer.organizationId));
      await db
        .update(organizations)
        .set({ status: "ACTIVE" })
        .where(eq(organizations.id, otherBuyer.organizationId));
      await db
        .update(organizations)
        .set({ status: "ACTIVE" })
        .where(eq(organizations.id, supplier.organizationId));

      await db.insert(supplierCoverageAreas).values({
        organizationId: supplier.organizationId,
        type: "BRASIL",
      });

      const [segment] = await db
        .insert(segments)
        .values({ slug: "outbox-test-seg", name: "Teste Outbox" })
        .returning({ id: segments.id });
      const [category] = await db
        .insert(categories)
        .values({
          segmentId: segment.id,
          slug: "outbox-test-cat",
          name: "Categoria Outbox",
        })
        .returning({ id: categories.id });
      const [product] = await db
        .insert(canonicalProducts)
        .values({
          categoryId: category.id,
          name: "Produto Teste Outbox",
          baseUnit: "UN",
        })
        .returning({ id: canonicalProducts.id });
      productId = product.id;

      await db.insert(supplierOffers).values({
        supplierOrganizationId: supplier.organizationId,
        productId,
        sku: "SKU-OUTBOX-1",
        packUnit: "UN",
        packQuantity: "1",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 1000,
        isActive: true,
      });
    }, 60_000);

    afterAll(async () => {
      await drop?.();
    });

    it("deduplica enqueue por idempotencyKey, recupera lease expirado, registra dead-letter, reprocessa via admin e expõe falha ao comprador", async () => {
      const db = getDb();
      const buyerIdentity = {
        userId: buyer.userId,
        organizationId: buyer.organizationId,
      };
      const otherBuyerIdentity = {
        userId: otherBuyer.userId,
        organizationId: otherBuyer.organizationId,
      };

      const sent = await sendRfq(
        buyerIdentity,
        {
          title: "Cotação com falha simulada",
          cep: "01001000",
          deadlineAt: new Date(Date.now() + 24 * 60 * 60_000),
          mode: "TARGETED",
          supplierIds: [supplier.organizationId],
          items: [
            {
              productId,
              description: "Produto Teste Outbox",
              quantity: 2,
              unit: "UN",
            },
          ],
        },
        "corr-rfq-fail-001",
      );

      expect(sent.invites).toHaveLength(1);
      expect(sent.invites[0].emailQueued).toBe(true);

      const [invite] = await db
        .select()
        .from(rfqInvites)
        .where(eq(rfqInvites.rfqId, sent.id));
      expect(invite).toBeDefined();

      // Deduplicate enqueue with same idempotencyKey
      const store = createDrizzleOutboxStore(db);
      const service = new OutboxService(store);
      const duplicate = await service.enqueue({
        type: "RFQ_INVITE_SENT",
        aggregateType: "rfq_invite",
        aggregateId: invite.id,
        channel: "EMAIL",
        idempotencyKey: `rfq-invite:${invite.id}`,
        correlationId: "corr-rfq-fail-001",
        recipientEmail: "dup@example.com",
        payload: {
          inviteId: invite.id,
          buyerName: "Comprador",
          supplierName: "Fornecedor",
          itemCount: 1,
        },
      });
      const outboxRows = await db
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.aggregateId, invite.id));
      expect(outboxRows).toHaveLength(1);
      expect(outboxRows[0].id).toBe(duplicate.id);
      expect(outboxRows[0].correlationId).toBe("corr-rfq-fail-001");

      // Simulate abandoned PROCESSING lease that expired and then fails terminally
      let now = new Date(outboxRows[0].createdAt.getTime() + 5_000);
      await db
        .update(outboxEvents)
        .set({
          status: "PROCESSING",
          attempts: 1,
          availableAt: new Date(now.getTime() - 1_000),
          lockedBy: "crashed-worker",
        })
        .where(eq(outboxEvents.id, outboxRows[0].id));

      const failingEmail = {
        send: vi.fn(async () => {
          throw new ResendDeliveryError(
            "Resend retornou HTTP 503 para 12345678901 / 12345678000199 / 11987654321 / 1133334444.",
          );
        }),
      };
      const dispatcher = new OutboxDispatcher(store, {
        email: failingEmail,
        makeInviteLink: async () => "http://localhost:3000/r/test-token",
        maxAttempts: 2,
        baseDelayMs: 1_000,
        clock: () => now,
      });

      const batch = await dispatcher.processPendingWithMetrics(10);
      expect(batch.results).toEqual([
        { id: outboxRows[0].id, status: "FAILED", whatsAppUrl: undefined },
      ]);
      expect(batch.metrics.failed).toBe(1);

      // Buyer sees the delivery failure on both /cotacoes and /cotacoes/[id]
      const comparison = await readComparison(buyerIdentity, sent.id);
      expect(comparison.deliveries).toHaveLength(1);
      expect(comparison.deliveries[0]).toMatchObject({
        inviteId: invite.id,
        emailStatus: "FAILED",
        attempts: 2,
        lastError:
          "Resend retornou HTTP 503 para [REDACTED] / [REDACTED] / [REDACTED] / [REDACTED].",
      });
      const rfqList = await listRfqs(buyerIdentity);
      expect(
        rfqList.find((row) => row.id === sent.id)?.failedDeliveryCount,
      ).toBe(1);

      // Other buyer cannot read this RFQ's delivery status
      await expect(readComparison(otherBuyerIdentity, sent.id)).rejects.toThrow(
        /não encontrad/i,
      );

      // Metrics report failed job and retries
      const metrics = await getOutboxMetrics(db, now);
      expect(metrics.failed).toBeGreaterThanOrEqual(1);
      expect(metrics.totalRetries).toBeGreaterThanOrEqual(1);
      expect(
        metrics.byJobType.find((item) => item.type === "RFQ_INVITE_SENT"),
      ).toMatchObject({
        failed: 1,
        retries: 1,
      });

      // Admin API guards
      cookie.value = undefined;
      expect(
        (await getAdminOutbox(request("GET", "/api/admin/outbox"))).status,
      ).toBe(401);
      cookie.value = buyer.token;
      expect(
        (await getAdminOutbox(request("GET", "/api/admin/outbox"))).status,
      ).toBe(403);
      expect(
        (
          await requeueOutbox(
            request("POST", `/api/admin/outbox/${outboxRows[0].id}/requeue`),
            params(outboxRows[0].id),
          )
        ).status,
      ).toBe(403);

      // Platform admin reads dead-letter and requeues the failed job
      cookie.value = admin.token;
      const outboxRes = await getAdminOutbox(
        request("GET", "/api/admin/outbox"),
      );
      expect(outboxRes.status).toBe(200);
      const outboxBody = await outboxRes.json();
      expect(outboxBody.deadLetter).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: outboxRows[0].id,
            correlationId: "corr-rfq-fail-001",
            lastError:
              "Resend retornou HTTP 503 para [REDACTED] / [REDACTED] / [REDACTED] / [REDACTED].",
          }),
        ]),
      );

      // Expired delivery token on the invite cannot be reactivated by requeue
      const magicSecret = process.env.NOTIFICATIONS_MAGIC_SECRET!;
      await db
        .update(rfqInvites)
        .set({
          magicTokenHash: "0".repeat(64),
          tokenExpiresAt: new Date(Date.now() - 60_000),
        })
        .where(eq(rfqInvites.id, invite.id));

      const expiredRequeueRes = await requeueOutbox(
        request("POST", `/api/admin/outbox/${outboxRows[0].id}/requeue`),
        params(outboxRows[0].id),
      );
      expect(expiredRequeueRes.status).toBe(409);

      // Reset invite to unissued state (no expired token) so requeue is allowed
      await db
        .update(rfqInvites)
        .set({
          magicTokenHash: null,
          tokenExpiresAt: null,
        })
        .where(eq(rfqInvites.id, invite.id));

      const requeueRes = await requeueOutbox(
        request("POST", `/api/admin/outbox/${outboxRows[0].id}/requeue`),
        params(outboxRows[0].id),
      );
      expect(requeueRes.status).toBe(200);
      const requeued = await requeueRes.json();
      expect(requeued.job).toMatchObject({
        id: outboxRows[0].id,
        status: "PENDING",
        attempts: 0,
      });

      // Audit log recorded for requeue
      const [audit] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "outbox.requeued"),
            eq(auditLogs.entityId, outboxRows[0].id),
          ),
        );
      expect(audit).toMatchObject({
        source: "ADMIN",
        outcome: "SUCCESS",
      });

      // Stale worker from an earlier attempt=1 cycle cannot overwrite the requeued attempt=1 cycle
      now = new Date(Date.now() + 60_000);
      const [claimedAfterRequeue] = await store.claimDue(
        now,
        new Date(now.getTime() + 60_000),
        1,
        { workerId: "crashed-worker" },
      );
      expect(claimedAfterRequeue).toMatchObject({
        id: outboxRows[0].id,
        attempts: 1,
        status: "PROCESSING",
      });
      expect(claimedAfterRequeue.lockedBy).not.toBe("crashed-worker");
      await expect(
        store.settle(
          outboxRows[0].id,
          1,
          {
            status: "FAILED",
            processedAt: now,
            deadLetteredAt: now,
            lastError: "stale worker error",
          },
          { lockedBy: "crashed-worker" },
        ),
      ).resolves.toBe(false);

      // Release the test claim back to PENDING so the dispatcher can process and succeed
      await db
        .update(outboxEvents)
        .set({
          status: "PENDING",
          attempts: 0,
          availableAt: now,
          lockedAt: null,
          lockedBy: null,
        })
        .where(eq(outboxEvents.id, outboxRows[0].id));

      // Worker recovers, re-issues a fresh delivery link for the expired token, and succeeds
      const tokens = new MagicTokenService(createDrizzleMagicTokenStore(db));
      const succeedingDispatcher = new OutboxDispatcher(store, {
        email: {
          send: vi.fn(async () => ({
            id: randomUUID(),
            provider: "sink" as const,
          })),
        },
        makeInviteLink: async (inviteId) => {
          const { token } = await tokens.issueDeliveryToken(
            inviteId,
            magicSecret,
          );
          return `http://localhost:3000/r/${token}`;
        },
        clock: () => now,
      });
      const recovered = await succeedingDispatcher.processPending(10);
      expect(recovered).toEqual([
        { id: outboxRows[0].id, status: "SENT", whatsAppUrl: undefined },
      ]);

      const updatedComparison = await readComparison(buyerIdentity, sent.id);
      expect(updatedComparison.deliveries[0]).toMatchObject({
        emailStatus: "SENT",
        lastError: null,
      });
    });
  },
);
