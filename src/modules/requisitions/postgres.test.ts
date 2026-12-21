import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as cancelRoute } from "@/app/api/requisitions/[id]/cancel/route";
import { POST as convertRoute } from "@/app/api/requisitions/[id]/convert/route";
import { POST as decisionRoute } from "@/app/api/requisitions/[id]/decision/route";
import {
  GET as getRequisitionRoute,
  PATCH as patchRequisitionRoute,
} from "@/app/api/requisitions/[id]/route";
import { POST as submitRoute } from "@/app/api/requisitions/[id]/submit/route";
import {
  GET as listRequisitionsRoute,
  POST as createRequisitionRoute,
} from "@/app/api/requisitions/route";
import { getDb } from "@/db";
import {
  auditLogs,
  canonicalProducts,
  categories,
  outboxEvents,
  purchaseRequisitionEvents,
  rfqItems,
  rfqs,
  segments,
} from "@/db/schema";
import { renderNotificationEmail } from "@/modules/notifications/email-templates";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  params,
  registerCompany,
  request,
} from "../../../tests/support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

describe.skipIf(!managementUrl)(
  "purchase requisitions, approval RBAC/SoD, notifications and RFQ conversion",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let orgA: Awaited<ReturnType<typeof registerCompany>>;
    let orgB: Awaited<ReturnType<typeof registerCompany>>;
    let soloOrg: Awaited<ReturnType<typeof registerCompany>>;
    let supplierOrg: Awaited<ReturnType<typeof registerCompany>>;
    let adminA: Awaited<ReturnType<typeof addMember>>;
    let buyerAgentA: Awaited<ReturnType<typeof addMember>>;
    let viewerA: Awaited<ReturnType<typeof addMember>>;
    let salesAgentA: Awaited<ReturnType<typeof addMember>>;
    let productId: string;

    beforeAll(async () => {
      drop = await createTestDatabase("supplyhub_requisitions");
      await resetRateLimitsForTests();
      orgA = await registerCompany(91000001, "BUYER");
      orgB = await registerCompany(91000002, "BUYER");
      soloOrg = await registerCompany(91000003, "BUYER");
      supplierOrg = await registerCompany(91000004, "SUPPLIER");

      adminA = await addMember(
        orgA.organizationId,
        "ADMIN",
        "admin-a@example.com",
      );
      buyerAgentA = await addMember(
        orgA.organizationId,
        "BUYER_AGENT",
        "buyer-a@example.com",
      );
      viewerA = await addMember(
        orgA.organizationId,
        "VIEWER",
        "viewer-a@example.com",
      );
      salesAgentA = await addMember(
        orgA.organizationId,
        "SALES_AGENT",
        "sales-a@example.com",
      );

      const segmentId = randomUUID();
      const categoryId = randomUUID();
      productId = randomUUID();
      await getDb().transaction(async (tx) => {
        await tx.insert(segments).values({
          id: segmentId,
          slug: "req-seg",
          name: "Segmento Req",
        });
        await tx.insert(categories).values({
          id: categoryId,
          segmentId,
          slug: "req-cat",
          name: "Categoria Req",
        });
        await tx.insert(canonicalProducts).values({
          id: productId,
          categoryId,
          name: "Luva Nitrílica Caixa 100un",
          baseUnit: "UN",
        });
      });
    });

    afterAll(async () => {
      await drop?.();
    });

    it("enforces buyer org, RBAC, tenant isolation, approval/rejection notifications, and conversion without duplicating items", async () => {
      const payload = {
        title: "Reposição de luvas e bancada",
        justification: "Estoque crítico na unidade central.",
        costCenter: "CC-300",
        urgency: "HIGH",
        deliveryCep: "01001-000",
        deliveryState: "SP",
        deliveryCity: "São Paulo",
        items: [
          {
            productId,
            quantity: 5,
            specifications: "Tamanho M, sem pó",
          },
          {
            description: "Bancada inox sob medida 120cm",
            specifications: "Aço 304 escovado",
            quantity: 1,
            unit: "UN",
          },
        ],
      };

      // Supplier-only organization is forbidden
      cookie.value = supplierOrg.token;
      expect(
        (
          await createRequisitionRoute(
            request("POST", "/api/requisitions", payload),
          )
        ).status,
      ).toBe(403);

      // VIEWER and SALES_AGENT cannot create requisitions
      for (const member of [viewerA, salesAgentA]) {
        cookie.value = member.token;
        expect(
          (
            await createRequisitionRoute(
              request("POST", "/api/requisitions", payload),
            )
          ).status,
        ).toBe(403);
      }

      // BUYER_AGENT creates draft requisition
      cookie.value = buyerAgentA.token;
      const createRes = await createRequisitionRoute(
        request("POST", "/api/requisitions", payload),
      );
      expect(createRes.status).toBe(201);
      const { id: reqId, status: createdStatus } = (await createRes.json()) as {
        id: string;
        status: string;
      };
      expect(createdStatus).toBe("DRAFT");

      // VIEWER can read but cannot submit or edit
      cookie.value = viewerA.token;
      const viewerGet = await getRequisitionRoute(
        request("GET", `/api/requisitions/${reqId}`),
        params(reqId),
      );
      expect(viewerGet.status).toBe(200);
      const viewerBody = (await viewerGet.json()) as {
        capabilities: {
          canEdit: boolean;
          canSubmit: boolean;
          canApprove: boolean;
        };
      };
      expect(viewerBody.capabilities.canEdit).toBe(false);
      expect(viewerBody.capabilities.canSubmit).toBe(false);
      expect(viewerBody.capabilities.canApprove).toBe(false);
      expect(
        (
          await submitRoute(
            request("POST", `/api/requisitions/${reqId}/submit`),
            params(reqId),
          )
        ).status,
      ).toBe(403);

      // Cross-tenant isolation: Org B gets 404 on every endpoint
      cookie.value = orgB.token;
      expect(
        (
          await getRequisitionRoute(
            request("GET", `/api/requisitions/${reqId}`),
            params(reqId),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await patchRequisitionRoute(
            request("PATCH", `/api/requisitions/${reqId}`, payload),
            params(reqId),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await decisionRoute(
            request("POST", `/api/requisitions/${reqId}/decision`, {
              decision: "APPROVE",
            }),
            params(reqId),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await convertRoute(
            request("POST", `/api/requisitions/${reqId}/convert`),
            params(reqId),
          )
        ).status,
      ).toBe(404);

      // Org B list does not leak Org A's requisition
      const orgBList = (await (
        await listRequisitionsRoute(request("GET", "/api/requisitions"))
      ).json()) as { requisitions: { id: string }[] };
      expect(orgBList.requisitions).toHaveLength(0);

      // BUYER_AGENT edits draft and submits for approval
      cookie.value = buyerAgentA.token;
      const patchRes = await patchRequisitionRoute(
        request("PATCH", `/api/requisitions/${reqId}`, {
          ...payload,
          title: "Reposição de luvas e bancada (revisado)",
        }),
        params(reqId),
      );
      expect(patchRes.status).toBe(200);

      // Cannot convert before approval
      expect(
        (
          await convertRoute(
            request("POST", `/api/requisitions/${reqId}/convert`),
            params(reqId),
          )
        ).status,
      ).toBe(409);

      const submitRes = await submitRoute(
        request("POST", `/api/requisitions/${reqId}/submit`),
        params(reqId),
      );
      expect(submitRes.status).toBe(200);

      // BUYER_AGENT cannot approve or reject (403 + DENIED audit log)
      const buyerApproveRes = await decisionRoute(
        request("POST", `/api/requisitions/${reqId}/decision`, {
          decision: "APPROVE",
        }),
        params(reqId),
      );
      expect(buyerApproveRes.status).toBe(403);
      const deniedAudits = await getDb()
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityId, reqId),
            eq(auditLogs.action, "purchase_requisition.decision_denied"),
            eq(auditLogs.outcome, "DENIED"),
          ),
        );
      expect(deniedAudits.length).toBeGreaterThanOrEqual(1);

      // ADMIN rejects without reason -> 400
      cookie.value = adminA.token;
      expect(
        (
          await decisionRoute(
            request("POST", `/api/requisitions/${reqId}/decision`, {
              decision: "REJECT",
              reason: "",
            }),
            params(reqId),
          )
        ).status,
      ).toBe(400);

      // ADMIN rejects with mandatory reason -> 200 + REQUISITION_REJECTED email queued
      const rejectRes = await decisionRoute(
        request("POST", `/api/requisitions/${reqId}/decision`, {
          decision: "REJECT",
          reason: "Ajustar quantidade de luvas para 3 caixas.",
        }),
        params(reqId),
      );
      expect(rejectRes.status).toBe(200);
      expect(await rejectRes.json()).toMatchObject({
        id: reqId,
        status: "REJECTED",
        idempotent: false,
      });

      // Re-submitting REJECT is idempotent and does not duplicate events/notifications
      const rejectAgain = await decisionRoute(
        request("POST", `/api/requisitions/${reqId}/decision`, {
          decision: "REJECT",
          reason: "Motivo repetido.",
        }),
        params(reqId),
      );
      expect(rejectAgain.status).toBe(200);
      expect(await rejectAgain.json()).toMatchObject({
        id: reqId,
        status: "REJECTED",
        idempotent: true,
      });

      // Conflicting decision (APPROVE on REJECTED) -> 409
      expect(
        (
          await decisionRoute(
            request("POST", `/api/requisitions/${reqId}/decision`, {
              decision: "APPROVE",
            }),
            params(reqId),
          )
        ).status,
      ).toBe(409);

      const rejectedNotifs = await getDb()
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.aggregateId, reqId),
            eq(outboxEvents.type, "REQUISITION_REJECTED"),
          ),
        );
      expect(rejectedNotifs).toHaveLength(1);
      const renderedReject = renderNotificationEmail({
        type: "REQUISITION_REJECTED",
        payload: rejectedNotifs[0].payload.event as {
          requesterName: string;
          approverName: string;
          requisitionTitle: string;
          reason: string;
          link: string;
        },
      });
      expect(renderedReject.text).toContain(
        "Ajustar quantidade de luvas para 3 caixas.",
      );

      // BUYER_AGENT edits rejected requisition and resubmits
      cookie.value = buyerAgentA.token;
      expect(
        (
          await patchRequisitionRoute(
            request("PATCH", `/api/requisitions/${reqId}`, {
              ...payload,
              items: [
                {
                  productId,
                  quantity: 3,
                  specifications: "Tamanho M, sem pó",
                },
                {
                  description: "Bancada inox sob medida 120cm",
                  specifications: "Aço 304 escovado",
                  quantity: 1,
                  unit: "UN",
                },
              ],
            }),
            params(reqId),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await submitRoute(
            request("POST", `/api/requisitions/${reqId}/submit`),
            params(reqId),
          )
        ).status,
      ).toBe(200);

      // OWNER approves requisition -> 200 + REQUISITION_APPROVED notification
      cookie.value = orgA.token;
      const approveRes = await decisionRoute(
        request("POST", `/api/requisitions/${reqId}/decision`, {
          decision: "APPROVE",
          reason: "Aprovado para cotação.",
        }),
        params(reqId),
      );
      expect(approveRes.status).toBe(200);
      expect(await approveRes.json()).toMatchObject({
        id: reqId,
        status: "APPROVED",
        idempotent: false,
      });

      // Re-approving is idempotent
      const approveAgain = await decisionRoute(
        request("POST", `/api/requisitions/${reqId}/decision`, {
          decision: "APPROVE",
        }),
        params(reqId),
      );
      expect(approveAgain.status).toBe(200);
      expect(await approveAgain.json()).toMatchObject({
        id: reqId,
        status: "APPROVED",
        idempotent: true,
      });

      const approvedNotifs = await getDb()
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.aggregateId, reqId),
            eq(outboxEvents.type, "REQUISITION_APPROVED"),
          ),
        );
      expect(approvedNotifs).toHaveLength(1);
      const renderedApprove = renderNotificationEmail({
        type: "REQUISITION_APPROVED",
        payload: approvedNotifs[0].payload.event as {
          requesterName: string;
          approverName: string;
          requisitionTitle: string;
          link: string;
        },
      });
      expect(renderedApprove.subject).toContain("aprovada");

      // BUYER_AGENT converts approved requisition to DRAFT RFQ without duplicating items
      cookie.value = buyerAgentA.token;
      const convertRes = await convertRoute(
        request("POST", `/api/requisitions/${reqId}/convert`),
        params(reqId),
      );
      expect(convertRes.status).toBe(201);
      const { rfqId, idempotent: firstIdempotent } =
        (await convertRes.json()) as { rfqId: string; idempotent: boolean };
      expect(firstIdempotent).toBe(false);

      // Calling convert a second time returns the exact same RFQ without duplicating items
      const convertAgain = await convertRoute(
        request("POST", `/api/requisitions/${reqId}/convert`),
        params(reqId),
      );
      expect(convertAgain.status).toBe(200);
      expect(await convertAgain.json()).toEqual({
        requisitionId: reqId,
        rfqId,
        idempotent: true,
      });

      const [draftRfq] = await getDb()
        .select()
        .from(rfqs)
        .where(eq(rfqs.id, rfqId));
      expect(draftRfq.status).toBe("DRAFT");
      expect(draftRfq.buyerOrganizationId).toBe(orgA.organizationId);
      expect(draftRfq.deliveryCep).toBe("01001000");
      expect(draftRfq.notes).toBeNull();

      const convertedItems = await getDb()
        .select()
        .from(rfqItems)
        .where(eq(rfqItems.rfqId, rfqId));
      expect(convertedItems).toHaveLength(2);
      expect(convertedItems.map((item) => item.productId)).toEqual([
        productId,
        null,
      ]);
      expect(convertedItems.map((item) => Number(item.quantity))).toEqual([
        3, 1,
      ]);

      // Cannot cancel after conversion
      expect(
        (
          await cancelRoute(
            request("POST", `/api/requisitions/${reqId}/cancel`, {}),
            params(reqId),
          )
        ).status,
      ).toBe(409);

      // Full event history recorded in order
      const events = await getDb()
        .select()
        .from(purchaseRequisitionEvents)
        .where(eq(purchaseRequisitionEvents.requisitionId, reqId));
      expect(events.map((event) => event.eventType)).toEqual([
        "CREATED",
        "UPDATED",
        "SUBMITTED",
        "REJECTED",
        "UPDATED",
        "SUBMITTED",
        "APPROVED",
        "CONVERTED_TO_RFQ",
      ]);
    });

    it("enforces segregation of duties in multi-approver orgs and allows solo-OWNER override in solo orgs", async () => {
      // Multi-approver orgA: OWNER creates and submits a requisition, then tries to self-approve -> 403
      cookie.value = orgA.token;
      const ownerCreate = await createRequisitionRoute(
        request("POST", "/api/requisitions", {
          title: "Compra aberta pelo OWNER",
          justification: "Teste de segregação de função.",
          urgency: "NORMAL",
          submit: true,
          items: [{ description: "Monitor 27 polegadas", quantity: 2 }],
        }),
      );
      expect(ownerCreate.status).toBe(201);
      const { id: multiOrgReqId } = (await ownerCreate.json()) as {
        id: string;
      };

      const selfApproveRes = await decisionRoute(
        request("POST", `/api/requisitions/${multiOrgReqId}/decision`, {
          decision: "APPROVE",
        }),
        params(multiOrgReqId),
      );
      expect(selfApproveRes.status).toBe(403);
      expect(await selfApproveRes.json()).toMatchObject({
        code: "SELF_APPROVAL_FORBIDDEN",
      });

      // Another approver (ADMIN in orgA) can approve OWNER's requisition
      cookie.value = adminA.token;
      const adminApproveRes = await decisionRoute(
        request("POST", `/api/requisitions/${multiOrgReqId}/decision`, {
          decision: "APPROVE",
        }),
        params(multiOrgReqId),
      );
      expect(adminApproveRes.status).toBe(200);
      expect(await adminApproveRes.json()).toMatchObject({
        status: "APPROVED",
      });

      // Solo-OWNER org: sole OWNER creates, submits, and self-approves without deadlock
      cookie.value = soloOrg.token;
      const soloCreate = await createRequisitionRoute(
        request("POST", "/api/requisitions", {
          title: "Compra conta solo",
          justification: "Empresa com único OWNER ativo.",
          urgency: "URGENT",
          submit: true,
          items: [{ description: "Papel sulfite A4 caixa", quantity: 10 }],
        }),
      );
      expect(soloCreate.status).toBe(201);
      const { id: soloReqId } = (await soloCreate.json()) as { id: string };

      const soloApprove = await decisionRoute(
        request("POST", `/api/requisitions/${soloReqId}/decision`, {
          decision: "APPROVE",
        }),
        params(soloReqId),
      );
      expect(soloApprove.status).toBe(200);
      expect(await soloApprove.json()).toMatchObject({
        status: "APPROVED",
        idempotent: false,
      });

      const soloEvents = await getDb()
        .select()
        .from(purchaseRequisitionEvents)
        .where(
          and(
            eq(purchaseRequisitionEvents.requisitionId, soloReqId),
            eq(purchaseRequisitionEvents.eventType, "APPROVED"),
          ),
        );
      expect(soloEvents).toHaveLength(1);
      expect(soloEvents[0].metadata).toMatchObject({ soloOwnerOverride: true });

      // SoD: an ADMIN who edits/submits another member's requisition cannot self-approve it
      cookie.value = buyerAgentA.token;
      const buyerDraftRes = await createRequisitionRoute(
        request("POST", "/api/requisitions", {
          title: "Compra editada por admin",
          justification: "Solicitação original do comprador.",
          urgency: "NORMAL",
          items: [{ description: "Seringa descartável 10ml", quantity: 50 }],
        }),
      );
      expect(buyerDraftRes.status).toBe(201);
      const { id: editedByAdminId } = (await buyerDraftRes.json()) as {
        id: string;
      };

      cookie.value = adminA.token;
      expect(
        (
          await patchRequisitionRoute(
            request("PATCH", `/api/requisitions/${editedByAdminId}`, {
              title: "Compra editada por admin",
              justification: "Alterada pelo administrador antes do envio.",
              urgency: "HIGH",
              items: [
                { description: "Seringa descartável 10ml", quantity: 500 },
              ],
            }),
            params(editedByAdminId),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await submitRoute(
            request("POST", `/api/requisitions/${editedByAdminId}/submit`),
            params(editedByAdminId),
          )
        ).status,
      ).toBe(200);

      const adminSelfApprove = await decisionRoute(
        request("POST", `/api/requisitions/${editedByAdminId}/decision`, {
          decision: "APPROVE",
        }),
        params(editedByAdminId),
      );
      expect(adminSelfApprove.status).toBe(403);
      expect(await adminSelfApprove.json()).toMatchObject({
        code: "SELF_APPROVAL_FORBIDDEN",
      });

      // Another approver (OWNER) who did not modify it can still approve
      cookie.value = orgA.token;
      const ownerApproveEdited = await decisionRoute(
        request("POST", `/api/requisitions/${editedByAdminId}/decision`, {
          decision: "APPROVE",
        }),
        params(editedByAdminId),
      );
      expect(ownerApproveEdited.status).toBe(200);

      // Two-approver org fallback: when OWNER and ADMIN both handled the content,
      // the OWNER can approve instead of the requisition deadlocking.
      cookie.value = orgA.token;
      const ownerDraftRes = await createRequisitionRoute(
        request("POST", "/api/requisitions", {
          title: "Compra tratada pelos dois aprovadores",
          justification: "OWNER abriu e ADMIN ajustou antes do envio.",
          urgency: "NORMAL",
          items: [
            { description: "Cadeira ergonômica operacional", quantity: 3 },
          ],
        }),
      );
      expect(ownerDraftRes.status).toBe(201);
      const { id: sharedApprovalReqId } = (await ownerDraftRes.json()) as {
        id: string;
      };

      cookie.value = adminA.token;
      expect(
        (
          await patchRequisitionRoute(
            request("PATCH", `/api/requisitions/${sharedApprovalReqId}`, {
              title: "Compra tratada pelos dois aprovadores",
              justification: "OWNER abriu e ADMIN ajustou antes do envio.",
              urgency: "HIGH",
              items: [
                { description: "Cadeira ergonômica operacional", quantity: 4 },
              ],
            }),
            params(sharedApprovalReqId),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await submitRoute(
            request("POST", `/api/requisitions/${sharedApprovalReqId}/submit`),
            params(sharedApprovalReqId),
          )
        ).status,
      ).toBe(200);

      const adminDeadlockedApprove = await decisionRoute(
        request("POST", `/api/requisitions/${sharedApprovalReqId}/decision`, {
          decision: "APPROVE",
        }),
        params(sharedApprovalReqId),
      );
      expect(adminDeadlockedApprove.status).toBe(403);

      cookie.value = orgA.token;
      const ownerFallbackApprove = await decisionRoute(
        request("POST", `/api/requisitions/${sharedApprovalReqId}/decision`, {
          decision: "APPROVE",
        }),
        params(sharedApprovalReqId),
      );
      expect(ownerFallbackApprove.status).toBe(200);
      expect(await ownerFallbackApprove.json()).toMatchObject({
        status: "APPROVED",
      });

      const fallbackEvents = await getDb()
        .select()
        .from(purchaseRequisitionEvents)
        .where(
          and(
            eq(purchaseRequisitionEvents.requisitionId, sharedApprovalReqId),
            eq(purchaseRequisitionEvents.eventType, "APPROVED"),
          ),
        );
      expect(fallbackEvents).toHaveLength(1);
      expect(fallbackEvents[0].metadata).toMatchObject({
        soloOwnerOverride: true,
      });
    });
  },
);
