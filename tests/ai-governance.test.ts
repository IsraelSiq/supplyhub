import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as getAdminSuggestions } from "@/app/api/admin/ai-suggestions/route";
import { GET as getAiPolicy } from "@/app/api/ai/policy/route";
import { POST as applySuggestion } from "@/app/api/ai/suggestions/[id]/apply/route";
import { POST as reviewSuggestion } from "@/app/api/ai/suggestions/[id]/review/route";
import { GET as getSuggestion } from "@/app/api/ai/suggestions/[id]/route";
import {
  GET as listSuggestions,
  POST as postSuggestion,
} from "@/app/api/ai/suggestions/route";
import { getDb } from "@/db";
import {
  aiSuggestionEvents,
  aiSuggestions,
  auditLogs,
  users,
} from "@/db/schema";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  params,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

describe.skipIf(!managementUrl)(
  "AI governance, provenance and human review",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let orgA: Awaited<ReturnType<typeof registerCompany>>;
    let orgB: Awaited<ReturnType<typeof registerCompany>>;
    let buyerAgentA: Awaited<ReturnType<typeof addMember>>;
    let viewerA: Awaited<ReturnType<typeof addMember>>;
    let platformAdmin: Awaited<ReturnType<typeof registerCompany>>;

    beforeAll(async () => {
      drop = await createTestDatabase("supplyhub_ai_governance");
      orgA = await registerCompany(91000001, "BUYER");
      orgB = await registerCompany(91000002, "SUPPLIER");
      buyerAgentA = await addMember(
        orgA.organizationId,
        "BUYER_AGENT",
        "buyer-agent-ai@example.com",
      );
      viewerA = await addMember(
        orgA.organizationId,
        "VIEWER",
        "viewer-ai@example.com",
      );
      platformAdmin = await registerCompany(91000003, "HYBRID");
      await getDb()
        .update(users)
        .set({ platformRole: "PLATFORM_ADMIN" })
        .where(eq(users.id, platformAdmin.userId));
      await resetRateLimitsForTests();
    });

    afterAll(async () => {
      await drop?.();
    });

    it("publishes the public AI governance and data minimization policy", async () => {
      cookie.value = undefined;
      const res = await getAiPolicy(request("GET", "/api/ai/policy"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.policy).toMatchObject({
        provisional: true,
        providerAgnostic: true,
        defaultProvider: "unconfigured",
        promptPayloadRetention: "HASH_AND_REDACTED_SUMMARY_ONLY",
      });
    });

    it("never produces fake success when no AI provider is configured (503 + audit)", async () => {
      cookie.value = buyerAgentA.token;
      const res = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "provider",
          targetDomain: "CATALOG_DESCRIPTION",
          targetEntityType: "canonical_product",
          rawInput: {
            title: "Luva nitrílica azul",
            email: "sigiloso@empresa.com.br",
          },
        }),
      );
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.code).toBe("AI_PROVIDER_UNAVAILABLE");
      expect(body.suggestion.review.status).toBe("PROVIDER_UNAVAILABLE");
      expect(body.suggestion.provenance.strippedFields).toContain("email");
      expect(body.suggestion.isConfirmedData).toBe(false);

      // Attempting to approve an unavailable suggestion must fail with 409
      cookie.value = orgA.token;
      const reviewRes = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${body.suggestion.id}/review`, {
          decision: "APPROVE",
        }),
        params(body.suggestion.id),
      );
      expect(reviewRes.status).toBe(409);
      await expect(reviewRes.json()).resolves.toMatchObject({
        code: "AI_SUGGESTION_NOT_REVIEWABLE",
      });
    });

    it("blocks suggestions that invent prices, stock, fiscal codes or confirmed specs", async () => {
      cookie.value = orgA.token;
      const res = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "CATALOG_DESCRIPTION",
          targetEntityType: "canonical_product",
          origin: "AI_GENERATED",
          provider: "local-mock",
          modelName: "mock-v1",
          modelVersion: "1.0.0",
          confidenceScore: 0.92,
          suggestedPayload: {
            suggestedDescription: "Produto de teste",
            unit_price_cents: 4500,
            ncm: "3926.20.00",
          },
          rawInput: { title: "Luva" },
        }),
      );
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toMatchObject({
        code: "AI_PROTECTED_FACT_FORBIDDEN",
      });

      const [audit] = await getDb()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, "ai.suggestion.blocked_protected_facts"))
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);
      expect(audit?.outcome).toBe("DENIED");

      // Free-text stock/quantity/pronta-entrega claim must also be blocked with 422
      const freeTextStockRes = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "CATALOG_DESCRIPTION",
          targetEntityType: "canonical_product",
          origin: "AI_GENERATED",
          provider: "local-mock",
          modelName: "mock-v1",
          modelVersion: "1.0.0",
          confidenceScore: 0.91,
          suggestedPayload: {
            suggestedDescription:
              "Quantidade: 20 disponíveis para pronta entrega.",
          },
          rawInput: { title: "Seringa" },
        }),
      );
      expect(freeTextStockRes.status).toBe(422);
      await expect(freeTextStockRes.json()).resolves.toMatchObject({
        code: "AI_PROTECTED_FACT_FORBIDDEN",
      });
    });

    it("flags low-confidence suggestions (including 0.4996) without fake success and blocks approval", async () => {
      cookie.value = orgA.token;
      const res = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "CATEGORY_CLASSIFICATION",
          targetEntityType: "canonical_product",
          origin: "AI_GENERATED",
          provider: "local-mock",
          modelName: "classifier",
          modelVersion: "0.2.0",
          confidenceScore: 0.4996,
          suggestedPayload: { suggestedCategorySlug: "higiene" },
          rawInput: { title: "Item genérico" },
        }),
      );
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body.code).toBe("AI_LOW_CONFIDENCE");
      expect(body.suggestion.provenance.confidenceScore).toBe(0.499);
      expect(body.suggestion.provenance.confidenceBand).toBe("LOW");
      expect(body.suggestion.review.status).toBe("LOW_CONFIDENCE");

      const reviewRes = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${body.suggestion.id}/review`, {
          decision: "APPROVE",
        }),
        params(body.suggestion.id),
      );
      expect(reviewRes.status).toBe(409);
    });

    it("enforces RBAC, human approval, overwrite confirmation, commercial confirmation and cross-tenant isolation", async () => {
      // VIEWER cannot request suggestions
      cookie.value = viewerA.token;
      const viewerCreate = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "COMMERCIAL_ACTION",
          targetEntityType: "rfq",
          origin: "HYBRID",
          provider: "rules-engine",
          modelName: "rfq-helper",
          modelVersion: "2.1.0",
          confidenceScore: 0.88,
          suggestedPayload: { draftNote: "Sugestão de texto para RFQ" },
          rawInput: { title: "Cotação clínica", cpf: "111.222.333-44" },
        }),
      );
      expect(viewerCreate.status).toBe(403);

      // BUYER_AGENT cannot use client-declared ingest mode (prevents provenance spoofing)
      cookie.value = buyerAgentA.token;
      const agentIngest = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "COMMERCIAL_ACTION",
          targetEntityType: "rfq",
          origin: "HYBRID",
          provider: "rules-engine",
          modelName: "rfq-helper",
          modelVersion: "2.1.0",
          confidenceScore: 0.88,
          suggestedPayload: { draftNote: "Tentativa de ingestão por agente" },
        }),
      );
      expect(agentIngest.status).toBe(403);

      // OWNER can ingest suggestion; provenance is marked client-declared & unverified, PII is stripped
      cookie.value = orgA.token;
      const createdRes = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "COMMERCIAL_ACTION",
          targetEntityType: "rfq",
          origin: "HYBRID",
          provider: "rules-engine",
          modelName: "rfq-helper",
          modelVersion: "2.1.0",
          confidenceScore: 0.88,
          suggestedPayload: { draftNote: "Sugestão de texto para RFQ" },
          rationale: "Baseado em histórico interno da organização.",
          groundedSources: ["internal-template:rfq-v2"],
          rawInput: {
            title: "Cotação clínica",
            cpf: "111.222.333-44",
            third_party_quote: "sigiloso",
          },
        }),
      );
      expect(createdRes.status).toBe(201);
      const createdBody = await createdRes.json();
      const suggestionId = createdBody.suggestion.id as string;
      expect(createdBody.suggestion).toMatchObject({
        generatedByAi: true,
        isConfirmedData: false,
        requiresHumanReview: true,
        provenance: {
          verified: false,
          origin: "HYBRID",
          provider: "client-declared:rules-engine",
          modelName: "rfq-helper",
          modelVersion: "2.1.0",
          confidenceScore: 0.88,
          confidenceBand: "HIGH",
        },
        review: {
          status: "PENDING_REVIEW",
          requiresCommercialConfirmation: true,
        },
      });
      expect(createdBody.suggestion.provenance.strippedFields).toEqual(
        expect.arrayContaining(["cpf", "third_party_quote"]),
      );

      // Cross-tenant isolation: Org B cannot see, review or apply Org A's suggestion
      cookie.value = orgB.token;
      const orgBGet = await getSuggestion(
        request("GET", `/api/ai/suggestions/${suggestionId}`),
        params(suggestionId),
      );
      expect(orgBGet.status).toBe(404);
      const orgBReview = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/review`, {
          decision: "APPROVE",
        }),
        params(suggestionId),
      );
      expect(orgBReview.status).toBe(404);

      // BUYER_AGENT cannot approve or apply
      cookie.value = buyerAgentA.token;
      const agentReview = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/review`, {
          decision: "APPROVE",
        }),
        params(suggestionId),
      );
      expect(agentReview.status).toBe(403);

      // OWNER cannot apply before approval
      cookie.value = orgA.token;
      const prematureApply = await applySuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/apply`, {
          explicitConfirmation: true,
          commercialActionConfirmed: true,
          confirmationSummary: "Tentativa antes da aprovação",
        }),
        params(suggestionId),
      );
      expect(prematureApply.status).toBe(409);
      await expect(prematureApply.json()).resolves.toMatchObject({
        code: "AI_SUGGESTION_APPROVAL_REQUIRED",
      });

      // OWNER approves suggestion
      const approveRes = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/review`, {
          decision: "APPROVE",
          reviewNotes: "Texto revisado e adequado para uso.",
        }),
        params(suggestionId),
      );
      expect(approveRes.status).toBe(200);
      const approveBody = await approveRes.json();
      expect(approveBody.suggestion.review).toMatchObject({
        status: "APPROVED",
        reviewedByUserId: orgA.userId,
      });

      // Applying over confirmed data without explicit overwrite authorization fails
      const blockedOverwrite = await applySuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/apply`, {
          explicitConfirmation: true,
          overwritesConfirmedData: true,
          allowOverwriteConfirmedData: false,
          commercialActionConfirmed: true,
          confirmationSummary: "Confirmado",
        }),
        params(suggestionId),
      );
      expect(blockedOverwrite.status).toBe(409);
      await expect(blockedOverwrite.json()).resolves.toMatchObject({
        code: "AI_OVERWRITE_CONFIRMATION_REQUIRED",
      });

      // Applying commercial action without commercial confirmation fails
      const blockedCommercial = await applySuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/apply`, {
          explicitConfirmation: true,
          overwritesConfirmedData: false,
          commercialActionConfirmed: false,
        }),
        params(suggestionId),
      );
      expect(blockedCommercial.status).toBe(409);
      await expect(blockedCommercial.json()).resolves.toMatchObject({
        code: "AI_COMMERCIAL_CONFIRMATION_REQUIRED",
      });

      // Applying with explicit overwrite + commercial confirmation succeeds
      const appliedRes = await applySuggestion(
        request("POST", `/api/ai/suggestions/${suggestionId}/apply`, {
          explicitConfirmation: true,
          overwritesConfirmedData: true,
          allowOverwriteConfirmedData: true,
          overwriteReason: "Atualização revisada pelo comprador responsável.",
          commercialActionConfirmed: true,
          confirmationSummary: "Aprovado para compor rascunho de cotação.",
        }),
        params(suggestionId),
      );
      expect(appliedRes.status).toBe(200);
      const appliedBody = await appliedRes.json();
      expect(appliedBody.suggestion.isConfirmedData).toBe(true);
      expect(appliedBody.suggestion.review).toMatchObject({
        status: "APPLIED",
        reviewedByUserId: orgA.userId,
        appliedByUserId: orgA.userId,
      });

      // Full provenance & event timeline is readable by Org A
      const detailRes = await getSuggestion(
        request("GET", `/api/ai/suggestions/${suggestionId}`),
        params(suggestionId),
      );
      expect(detailRes.status).toBe(200);
      const detailBody = await detailRes.json();
      expect(
        detailBody.events.map((e: { eventType: string }) => e.eventType),
      ).toEqual([
        "GENERATED",
        "APPLY_DENIED",
        "APPROVED",
        "APPLY_DENIED",
        "APPLY_DENIED",
        "APPLIED",
      ]);
      const appliedEvent = detailBody.events[detailBody.events.length - 1];
      expect(appliedEvent.reason).toContain(
        "Aprovado para compor rascunho de cotação.",
      );
      expect(appliedEvent.reason).toContain(
        "Atualização revisada pelo comprador responsável.",
      );
      expect(appliedEvent.metadata).toMatchObject({
        overwriteReason: "Atualização revisada pelo comprador responsável.",
        confirmationSummary: "Aprovado para compor rascunho de cotação.",
      });

      // ai_suggestion_events is append-only (UPDATE and DELETE blocked by DB trigger)
      const updateEventError = await getDb()
        .update(aiSuggestionEvents)
        .set({ reason: "tampered" })
        .where(eq(aiSuggestionEvents.id, appliedEvent.id))
        .then(
          () => null,
          (error: Error & { cause?: { message?: string } }) =>
            `${error.message} ${error.cause?.message ?? ""}`,
        );
      expect(updateEventError).toMatch(/imutáveis/i);

      const deleteEventError = await getDb()
        .delete(aiSuggestionEvents)
        .where(eq(aiSuggestionEvents.id, appliedEvent.id))
        .then(
          () => null,
          (error: Error & { cause?: { message?: string } }) =>
            `${error.message} ${error.cause?.message ?? ""}`,
        );
      expect(deleteEventError).toMatch(/expurgo autorizado/i);

      // List endpoint isolates by tenant
      const listA = await listSuggestions(
        request("GET", "/api/ai/suggestions?reviewStatus=APPLIED"),
      );
      expect(listA.status).toBe(200);
      const listABody = await listA.json();
      expect(listABody.suggestions).toHaveLength(1);

      cookie.value = orgB.token;
      const listB = await listSuggestions(
        request("GET", "/api/ai/suggestions"),
      );
      expect(listB.status).toBe(200);
      await expect(listB.json()).resolves.toEqual({ suggestions: [] });
    });

    it("expires suggestions past retention window and restricts admin oversight to PLATFORM_ADMIN", async () => {
      cookie.value = orgA.token;
      const createdRes = await postSuggestion(
        request("POST", "/api/ai/suggestions", {
          mode: "ingest",
          targetDomain: "CATALOG_ALIAS",
          targetEntityType: "canonical_product",
          origin: "RULE_BASED",
          provider: "local-rules",
          modelName: "alias-normalizer",
          modelVersion: "1.0.0",
          confidenceScore: 0.75,
          suggestedPayload: { suggestedAlias: "seringa 10 ml" },
          rawInput: { title: "Seringa 10ml" },
        }),
      );
      expect(createdRes.status).toBe(201);
      const { suggestion } = await createdRes.json();

      // Force retain_until into the past to test expiration enforcement
      await getDb()
        .update(aiSuggestions)
        .set({ retainUntil: new Date("2020-01-01T00:00:00.000Z") })
        .where(eq(aiSuggestions.id, suggestion.id));

      // Read/list paths enforce retention expiration even before review/apply
      const expiredGet = await getSuggestion(
        request("GET", `/api/ai/suggestions/${suggestion.id}`),
        params(suggestion.id),
      );
      expect(expiredGet.status).toBe(200);
      const expiredGetBody = await expiredGet.json();
      expect(expiredGetBody.suggestion.review.status).toBe("EXPIRED");
      expect(expiredGetBody.suggestion.suggestedPayload).toEqual({});

      const pendingList = await listSuggestions(
        request("GET", "/api/ai/suggestions?reviewStatus=PENDING_REVIEW"),
      );
      const pendingListBody = await pendingList.json();
      expect(
        pendingListBody.suggestions.some(
          (s: { id: string }) => s.id === suggestion.id,
        ),
      ).toBe(false);

      const expiredReview = await reviewSuggestion(
        request("POST", `/api/ai/suggestions/${suggestion.id}/review`, {
          decision: "APPROVE",
        }),
        params(suggestion.id),
      );
      expect(expiredReview.status).toBe(409);
      await expect(expiredReview.json()).resolves.toMatchObject({
        code: "AI_SUGGESTION_EXPIRED",
      });

      // Regular tenant user cannot access admin AI governance queue
      const forbiddenAdmin = await getAdminSuggestions(
        request("GET", "/api/admin/ai-suggestions"),
      );
      expect(forbiddenAdmin.status).toBe(403);

      // PLATFORM_ADMIN can audit across organizations
      cookie.value = platformAdmin.token;
      const okAdmin = await getAdminSuggestions(
        request(
          "GET",
          `/api/admin/ai-suggestions?organizationId=${orgA.organizationId}`,
        ),
      );
      expect(okAdmin.status).toBe(200);
      const adminBody = await okAdmin.json();
      expect(adminBody.suggestions.length).toBeGreaterThanOrEqual(4);
    });
  },
);
