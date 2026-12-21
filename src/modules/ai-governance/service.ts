import "server-only";

import { and, asc, desc, eq, gt, lte, ne, or, type SQL } from "drizzle-orm";
import { getDb } from "@/db";
import { aiSuggestionEvents, aiSuggestions } from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import type { TenantIdentity } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { assertNoInventedFacts } from "./guardrails";
import { minimizePromptInput } from "./minimization";
import {
  classifyConfidenceBand,
  computeAiSuggestionRetainUntil,
} from "./policy";
import {
  type AiProviderResult,
  type AiSuggestionProvider,
  unconfiguredAiProvider,
} from "./provider";
import type {
  ApplyAiSuggestionInput,
  CreateAiSuggestionInput,
  ListAiSuggestionsFilter,
  ReviewAiSuggestionInput,
} from "./validation";

export type AiSuggestionRow = typeof aiSuggestions.$inferSelect;
export type AiSuggestionEventRow = typeof aiSuggestionEvents.$inferSelect;

export type AiSuggestionView = {
  id: string;
  organizationId: string;
  requestedByUserId: string | null;
  targetDomain: AiSuggestionRow["targetDomain"];
  targetEntityType: string;
  targetEntityId: string | null;
  generatedByAi: true;
  isConfirmedData: boolean;
  requiresHumanReview: boolean;
  suggestedPayload: Record<string, unknown>;
  rationale: string | null;
  appliedSnapshot: Record<string, unknown> | null;
  provenance: {
    verified: boolean;
    origin: AiSuggestionRow["origin"];
    provider: string;
    modelName: string;
    modelVersion: string;
    confidenceScore: number | null;
    confidenceBand: AiSuggestionRow["confidenceBand"];
    generatedAt: string;
    inputHash: string;
    minimizedFields: string[];
    strippedFields: string[];
    groundedSources: string[];
    retainUntil: string;
  };
  review: {
    status: AiSuggestionRow["reviewStatus"];
    reviewedByUserId: string | null;
    reviewedAt: string | null;
    reviewNotes: string | null;
    appliedByUserId: string | null;
    appliedAt: string | null;
    requiresCommercialConfirmation: boolean;
  };
  failure: {
    code: string;
    message: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
};

export type AiSuggestionEventView = {
  id: string;
  eventType: AiSuggestionEventRow["eventType"];
  fromStatus: AiSuggestionEventRow["fromStatus"];
  toStatus: AiSuggestionEventRow["toStatus"];
  actorUserId: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type CreateAiSuggestionResult =
  | { ok: true; status: 201; suggestion: AiSuggestionView }
  | {
      ok: false;
      status: 422 | 503;
      code: "AI_LOW_CONFIDENCE" | "AI_PROVIDER_UNAVAILABLE";
      error: string;
      suggestion: AiSuggestionView;
    };

export function formatSuggestionView(
  row: AiSuggestionRow,
  now: Date = new Date(),
): AiSuggestionView {
  const confidenceScore =
    row.confidenceScore === null ? null : Number(row.confidenceScore);
  const pastRetention = row.retainUntil <= now;
  const isExpired = row.reviewStatus === "EXPIRED" || pastRetention;
  const effectiveStatus =
    isExpired && row.reviewStatus !== "APPLIED" ? "EXPIRED" : row.reviewStatus;
  return {
    id: row.id,
    organizationId: row.organizationId,
    requestedByUserId: row.requestedByUserId,
    targetDomain: row.targetDomain,
    targetEntityType: row.targetEntityType,
    targetEntityId: row.targetEntityId,
    generatedByAi: true,
    isConfirmedData: effectiveStatus === "APPLIED" && !isExpired,
    requiresHumanReview:
      effectiveStatus === "PENDING_REVIEW" ||
      effectiveStatus === "LOW_CONFIDENCE" ||
      effectiveStatus === "PROVIDER_UNAVAILABLE",
    suggestedPayload: isExpired ? {} : row.suggestedPayload,
    rationale: isExpired ? null : row.rationale,
    appliedSnapshot: isExpired ? null : row.appliedSnapshot,
    provenance: {
      verified: !row.provider.startsWith("client-declared:"),
      origin: row.origin,
      provider: row.provider,
      modelName: row.modelName,
      modelVersion: row.modelVersion,
      confidenceScore,
      confidenceBand: row.confidenceBand,
      generatedAt: row.generatedAt.toISOString(),
      inputHash: row.inputHash,
      minimizedFields: row.minimizedFields,
      strippedFields: row.strippedFields,
      groundedSources: row.groundedSources,
      retainUntil: row.retainUntil.toISOString(),
    },
    review: {
      status: effectiveStatus,
      reviewedByUserId: row.reviewedByUserId,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      reviewNotes: row.reviewNotes,
      appliedByUserId: row.appliedByUserId,
      appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
      requiresCommercialConfirmation: row.requiresCommercialConfirmation,
    },
    failure: row.failureCode
      ? { code: row.failureCode, message: row.failureMessage }
      : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatEventView(row: AiSuggestionEventRow): AiSuggestionEventView {
  return {
    id: row.id,
    eventType: row.eventType,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    actorUserId: row.actorUserId,
    reason: row.reason,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  };
}

async function resolveTenantRole(identity: TenantIdentity) {
  return withTenant(identity, "company:read", async (_tx, tenant) => tenant);
}

export async function createAiSuggestion(
  identity: TenantIdentity,
  input: CreateAiSuggestionInput,
  correlationId?: string,
  options?: { provider?: AiSuggestionProvider; now?: Date },
): Promise<CreateAiSuggestionResult> {
  const tenant = await resolveTenantRole(identity);
  if (tenant.role === "VIEWER") {
    await recordAuditEvent(getDb(), {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: "ai.suggestion.create",
      entityType: "ai_suggestion",
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: {
        reason: "viewer_cannot_request_ai_suggestion",
        targetDomain: input.targetDomain,
      },
    });
    throw new AuthError(
      403,
      "Seu perfil não tem permissão para solicitar sugestões de IA.",
    );
  }

  const now = options?.now ?? new Date();
  const retainUntil = computeAiSuggestionRetainUntil(now);
  const minimized = minimizePromptInput(input.rawInput);
  const requiresCommercialConfirmation =
    input.targetDomain === "COMMERCIAL_ACTION" ||
    Boolean(input.requiresCommercialConfirmation);

  let providerResult: AiProviderResult;
  if (input.mode === "ingest") {
    if (!hasPermission(tenant.role, "company:write")) {
      await recordAuditEvent(getDb(), {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "ai.suggestion.ingest",
        entityType: "ai_suggestion",
        outcome: "DENIED",
        source: "API",
        correlationId,
        metadata: {
          reason: "insufficient_role_for_client_ingest",
          role: tenant.role,
          targetDomain: input.targetDomain,
        },
        createdAt: now,
      });
      throw new AuthError(
        403,
        "Apenas responsáveis autorizados (OWNER ou ADMIN) podem importar sugestões declaradas manualmente.",
      );
    }
    const baseProvider = input.provider.startsWith("client-declared:")
      ? input.provider.slice("client-declared:".length).trim()
      : input.provider;
    const declaredProvider = `client-declared:${baseProvider}`;
    providerResult = {
      status: "OK",
      provider: declaredProvider,
      modelName: input.modelName,
      modelVersion: input.modelVersion,
      origin: input.origin,
      confidenceScore: input.confidenceScore,
      suggestedPayload: input.suggestedPayload,
      rationale: input.rationale,
      groundedSources: input.groundedSources,
    };
  } else {
    const provider = options?.provider ?? unconfiguredAiProvider;
    try {
      providerResult = await provider.generate({
        organizationId: tenant.organizationId,
        targetDomain: input.targetDomain,
        targetEntityType: input.targetEntityType,
        targetEntityId: input.targetEntityId ?? null,
        minimizedInput: minimized.minimizedInput,
        correlationId: correlationId ?? "ai-governance",
      });
    } catch {
      providerResult = {
        status: "UNAVAILABLE",
        provider: provider.name,
        modelName: "unknown",
        modelVersion: "unknown",
        errorCode: "AI_PROVIDER_ERROR",
        errorMessage: "O provedor de IA falhou ao responder.",
      };
    }
  }

  if (providerResult.status === "UNAVAILABLE") {
    const [created] = await getDb().transaction(async (tx) => {
      const inserted = await tx
        .insert(aiSuggestions)
        .values({
          organizationId: tenant.organizationId,
          requestedByUserId: tenant.userId,
          targetDomain: input.targetDomain,
          targetEntityType: input.targetEntityType,
          targetEntityId: input.targetEntityId ?? null,
          origin: "AI_GENERATED",
          provider: providerResult.provider,
          modelName: providerResult.modelName ?? "unknown",
          modelVersion: providerResult.modelVersion ?? "unknown",
          confidenceScore: null,
          confidenceBand: "NONE",
          reviewStatus: "PROVIDER_UNAVAILABLE",
          requiresCommercialConfirmation,
          inputHash: minimized.inputHash,
          minimizedFields: minimized.minimizedFields,
          strippedFields: minimized.strippedFields,
          suggestedPayload: {},
          failureCode: providerResult.errorCode,
          failureMessage: providerResult.errorMessage,
          retainUntil,
          generatedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx.insert(aiSuggestionEvents).values({
        suggestionId: inserted[0].id,
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        eventType: "PROVIDER_FAILED",
        fromStatus: null,
        toStatus: "PROVIDER_UNAVAILABLE",
        reason: providerResult.errorMessage,
        metadata: {
          provider: providerResult.provider,
          errorCode: providerResult.errorCode,
        },
        createdAt: now,
      });

      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "ai.suggestion.provider_unavailable",
        entityType: "ai_suggestion",
        entityId: inserted[0].id,
        outcome: "FAILURE",
        source: "API",
        correlationId,
        metadata: {
          provider: providerResult.provider,
          errorCode: providerResult.errorCode,
          targetDomain: input.targetDomain,
          strippedFieldsCount: minimized.strippedFields.length,
        },
        createdAt: now,
      });

      return inserted;
    });

    return {
      ok: false,
      status: 503,
      code: "AI_PROVIDER_UNAVAILABLE",
      error: providerResult.errorMessage,
      suggestion: formatSuggestionView(created),
    };
  }

  try {
    assertNoInventedFacts(providerResult.suggestedPayload);
  } catch (err) {
    await recordAuditEvent(getDb(), {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: "ai.suggestion.blocked_protected_facts",
      entityType: "ai_suggestion",
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: {
        provider: providerResult.provider,
        modelName: providerResult.modelName,
        targetDomain: input.targetDomain,
      },
      createdAt: now,
    });
    throw err;
  }

  const clampedScore = Math.max(0, Math.min(1, providerResult.confidenceScore));
  const confidenceBand = classifyConfidenceBand(clampedScore);
  let normalizedScore = Math.floor(clampedScore * 1000 + 1e-9) / 1000;
  if (confidenceBand === "LOW" && normalizedScore >= 0.5) {
    normalizedScore = 0.499;
  } else if (confidenceBand === "MEDIUM" && normalizedScore >= 0.8) {
    normalizedScore = 0.799;
  }
  const isLowConfidence = confidenceBand === "LOW" || confidenceBand === "NONE";
  const reviewStatus = isLowConfidence ? "LOW_CONFIDENCE" : "PENDING_REVIEW";
  const failureCode = isLowConfidence ? "AI_LOW_CONFIDENCE" : null;
  const failureMessage = isLowConfidence
    ? "Confiança da sugestão abaixo do limite mínimo (0,50); revisão ou uso automático bloqueados."
    : null;

  const [created] = await getDb().transaction(async (tx) => {
    const inserted = await tx
      .insert(aiSuggestions)
      .values({
        organizationId: tenant.organizationId,
        requestedByUserId: tenant.userId,
        targetDomain: input.targetDomain,
        targetEntityType: input.targetEntityType,
        targetEntityId: input.targetEntityId ?? null,
        origin: providerResult.origin,
        provider: providerResult.provider,
        modelName: providerResult.modelName,
        modelVersion: providerResult.modelVersion,
        confidenceScore: normalizedScore.toFixed(3),
        confidenceBand,
        reviewStatus,
        requiresCommercialConfirmation,
        inputHash: minimized.inputHash,
        minimizedFields: minimized.minimizedFields,
        strippedFields: minimized.strippedFields,
        suggestedPayload: providerResult.suggestedPayload,
        rationale: providerResult.rationale ?? null,
        groundedSources: providerResult.groundedSources ?? [],
        failureCode,
        failureMessage,
        retainUntil,
        generatedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx.insert(aiSuggestionEvents).values({
      suggestionId: inserted[0].id,
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      eventType: isLowConfidence ? "FLAGGED_LOW_CONFIDENCE" : "GENERATED",
      fromStatus: null,
      toStatus: reviewStatus,
      reason: failureMessage,
      metadata: {
        origin: providerResult.origin,
        provider: providerResult.provider,
        modelName: providerResult.modelName,
        modelVersion: providerResult.modelVersion,
        confidenceScore: normalizedScore,
        confidenceBand,
        strippedFieldsCount: minimized.strippedFields.length,
      },
      createdAt: now,
    });

    await recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: isLowConfidence
        ? "ai.suggestion.low_confidence"
        : "ai.suggestion.generated",
      entityType: "ai_suggestion",
      entityId: inserted[0].id,
      outcome: isLowConfidence ? "FAILURE" : "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        origin: providerResult.origin,
        provider: providerResult.provider,
        modelName: providerResult.modelName,
        modelVersion: providerResult.modelVersion,
        confidenceScore: normalizedScore,
        confidenceBand,
        targetDomain: input.targetDomain,
        requiresCommercialConfirmation,
        strippedFieldsCount: minimized.strippedFields.length,
      },
      createdAt: now,
    });

    return inserted;
  });

  if (isLowConfidence) {
    return {
      ok: false,
      status: 422,
      code: "AI_LOW_CONFIDENCE",
      error: failureMessage!,
      suggestion: formatSuggestionView(created),
    };
  }

  return {
    ok: true,
    status: 201,
    suggestion: formatSuggestionView(created),
  };
}

export async function listAiSuggestions(
  identity: TenantIdentity,
  filter: ListAiSuggestionsFilter = {},
): Promise<{ suggestions: AiSuggestionView[] }> {
  return withTenant(identity, "company:read", async (tx, tenant) => {
    const now = new Date();
    const conditions: SQL[] = [
      eq(aiSuggestions.organizationId, tenant.organizationId),
    ];
    if (filter.reviewStatus === "EXPIRED") {
      conditions.push(
        or(
          eq(aiSuggestions.reviewStatus, "EXPIRED"),
          and(
            ne(aiSuggestions.reviewStatus, "APPLIED"),
            lte(aiSuggestions.retainUntil, now),
          ),
        )!,
      );
    } else if (filter.reviewStatus) {
      conditions.push(eq(aiSuggestions.reviewStatus, filter.reviewStatus));
      if (filter.reviewStatus !== "APPLIED") {
        conditions.push(gt(aiSuggestions.retainUntil, now));
      }
    }
    if (filter.targetDomain) {
      conditions.push(eq(aiSuggestions.targetDomain, filter.targetDomain));
    }
    if (filter.targetEntityType) {
      conditions.push(
        eq(aiSuggestions.targetEntityType, filter.targetEntityType),
      );
    }
    if (filter.targetEntityId) {
      conditions.push(eq(aiSuggestions.targetEntityId, filter.targetEntityId));
    }
    const rows = await tx
      .select()
      .from(aiSuggestions)
      .where(and(...conditions))
      .orderBy(desc(aiSuggestions.createdAt))
      .limit(filter.limit ?? 50);

    return { suggestions: rows.map((row) => formatSuggestionView(row, now)) };
  });
}

export async function getAiSuggestion(
  identity: TenantIdentity,
  suggestionId: string,
): Promise<{ suggestion: AiSuggestionView; events: AiSuggestionEventView[] }> {
  return withTenant(identity, "company:read", async (tx, tenant) => {
    const [row] = await tx
      .select()
      .from(aiSuggestions)
      .where(
        and(
          eq(aiSuggestions.id, suggestionId),
          eq(aiSuggestions.organizationId, tenant.organizationId),
        ),
      );
    if (!row) {
      throw new AuthError(404, "Sugestão de IA não encontrada.");
    }
    const events = await tx
      .select()
      .from(aiSuggestionEvents)
      .where(
        and(
          eq(aiSuggestionEvents.suggestionId, row.id),
          eq(aiSuggestionEvents.organizationId, tenant.organizationId),
        ),
      )
      .orderBy(asc(aiSuggestionEvents.createdAt));

    return {
      suggestion: formatSuggestionView(row),
      events: events.map(formatEventView),
    };
  });
}

async function expireSuggestionIfPastRetention(
  row: AiSuggestionRow,
  actorUserId: string,
  now: Date,
  correlationId?: string,
): Promise<boolean> {
  if (row.retainUntil > now) return false;
  await getDb().transaction(async (tx) => {
    const updated = await tx
      .update(aiSuggestions)
      .set({
        reviewStatus: "EXPIRED",
        suggestedPayload: {},
        rationale: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(aiSuggestions.id, row.id),
          eq(aiSuggestions.organizationId, row.organizationId),
          eq(aiSuggestions.reviewStatus, row.reviewStatus),
        ),
      )
      .returning({ id: aiSuggestions.id });
    if (updated.length === 0) return;

    await tx.insert(aiSuggestionEvents).values({
      suggestionId: row.id,
      organizationId: row.organizationId,
      actorUserId,
      eventType: "EXPIRED",
      fromStatus: row.reviewStatus,
      toStatus: "EXPIRED",
      reason: "Prazo de retenção da sugestão expirado.",
      createdAt: now,
    });
    await recordAuditEvent(tx, {
      organizationId: row.organizationId,
      actorUserId,
      action: "ai.suggestion.expired",
      entityType: "ai_suggestion",
      entityId: row.id,
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: { previousStatus: row.reviewStatus },
      createdAt: now,
    });
  });
  return true;
}

export async function reviewAiSuggestion(
  identity: TenantIdentity,
  suggestionId: string,
  input: ReviewAiSuggestionInput,
  correlationId?: string,
  options?: { now?: Date },
): Promise<{ suggestion: AiSuggestionView }> {
  const tenant = await resolveTenantRole(identity);
  const now = options?.now ?? new Date();

  if (!hasPermission(tenant.role, "company:write")) {
    await recordAuditEvent(getDb(), {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: "ai.suggestion.review",
      entityType: "ai_suggestion",
      entityId: suggestionId,
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: { reason: "insufficient_role", role: tenant.role },
      createdAt: now,
    });
    throw new AuthError(
      403,
      "Apenas responsáveis autorizados (OWNER ou ADMIN) podem revisar sugestões de IA.",
    );
  }

  const [existing] = await getDb()
    .select()
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.id, suggestionId),
        eq(aiSuggestions.organizationId, tenant.organizationId),
      ),
    );
  if (!existing) {
    throw new AuthError(404, "Sugestão de IA não encontrada.");
  }

  if (existing.reviewStatus !== "PENDING_REVIEW") {
    throw new AuthError(
      409,
      "Apenas sugestões pendentes de revisão com confiança adequada podem ser revisadas.",
      "AI_SUGGESTION_NOT_REVIEWABLE",
    );
  }

  if (
    await expireSuggestionIfPastRetention(
      existing,
      tenant.userId,
      now,
      correlationId,
    )
  ) {
    throw new AuthError(
      409,
      "Esta sugestão de IA expirou conforme a política de retenção.",
      "AI_SUGGESTION_EXPIRED",
    );
  }

  const nextStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
  const eventType = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";

  const [updated] = await getDb().transaction(async (tx) => {
    const rows = await tx
      .update(aiSuggestions)
      .set({
        reviewStatus: nextStatus,
        reviewedByUserId: tenant.userId,
        reviewedAt: now,
        reviewNotes: input.reviewNotes ?? null,
        updatedAt: now,
      })
      .where(
        and(
          eq(aiSuggestions.id, existing.id),
          eq(aiSuggestions.organizationId, tenant.organizationId),
          eq(aiSuggestions.reviewStatus, "PENDING_REVIEW"),
        ),
      )
      .returning();

    if (rows.length === 0) {
      throw new AuthError(
        409,
        "A sugestão já foi revisada por outro usuário.",
        "AI_SUGGESTION_NOT_REVIEWABLE",
      );
    }

    await tx.insert(aiSuggestionEvents).values({
      suggestionId: existing.id,
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      eventType,
      fromStatus: "PENDING_REVIEW",
      toStatus: nextStatus,
      reason: input.reviewNotes ?? null,
      metadata: {
        decision: input.decision,
        confidenceBand: existing.confidenceBand,
      },
      createdAt: now,
    });

    await recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action:
        input.decision === "APPROVE"
          ? "ai.suggestion.approved"
          : "ai.suggestion.rejected",
      entityType: "ai_suggestion",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        decision: input.decision,
        targetDomain: existing.targetDomain,
        provider: existing.provider,
        modelName: existing.modelName,
      },
      createdAt: now,
    });

    return rows;
  });

  return { suggestion: formatSuggestionView(updated) };
}

export async function applyAiSuggestion(
  identity: TenantIdentity,
  suggestionId: string,
  input: ApplyAiSuggestionInput,
  correlationId?: string,
  options?: { now?: Date },
): Promise<{ suggestion: AiSuggestionView }> {
  const tenant = await resolveTenantRole(identity);
  const now = options?.now ?? new Date();

  if (!hasPermission(tenant.role, "company:write")) {
    await recordAuditEvent(getDb(), {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: "ai.suggestion.apply",
      entityType: "ai_suggestion",
      entityId: suggestionId,
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: { reason: "insufficient_role", role: tenant.role },
      createdAt: now,
    });
    throw new AuthError(
      403,
      "Apenas responsáveis autorizados (OWNER ou ADMIN) podem aplicar sugestões de IA.",
    );
  }

  const [existing] = await getDb()
    .select()
    .from(aiSuggestions)
    .where(
      and(
        eq(aiSuggestions.id, suggestionId),
        eq(aiSuggestions.organizationId, tenant.organizationId),
      ),
    );
  if (!existing) {
    throw new AuthError(404, "Sugestão de IA não encontrada.");
  }

  const recordDeniedApply = async (reason: string, code: string) => {
    await getDb().transaction(async (tx) => {
      await tx.insert(aiSuggestionEvents).values({
        suggestionId: existing.id,
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        eventType: "APPLY_DENIED",
        fromStatus: existing.reviewStatus,
        toStatus: existing.reviewStatus,
        reason,
        metadata: { code },
        createdAt: now,
      });
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actorUserId: tenant.userId,
        action: "ai.suggestion.apply_denied",
        entityType: "ai_suggestion",
        entityId: existing.id,
        outcome: "DENIED",
        source: "API",
        correlationId,
        metadata: { code, reviewStatus: existing.reviewStatus },
        createdAt: now,
      });
    });
  };

  if (existing.reviewStatus !== "APPROVED") {
    await recordDeniedApply(
      "Sugestão precisa de aprovação humana prévia antes de ser aplicada.",
      "AI_SUGGESTION_APPROVAL_REQUIRED",
    );
    throw new AuthError(
      409,
      "A sugestão precisa ser aprovada por um responsável autorizado antes de ser aplicada.",
      "AI_SUGGESTION_APPROVAL_REQUIRED",
    );
  }

  if (
    await expireSuggestionIfPastRetention(
      existing,
      tenant.userId,
      now,
      correlationId,
    )
  ) {
    throw new AuthError(
      409,
      "Esta sugestão de IA expirou conforme a política de retenção.",
      "AI_SUGGESTION_EXPIRED",
    );
  }

  if (
    input.overwritesConfirmedData &&
    (!input.allowOverwriteConfirmedData ||
      !input.overwriteReason ||
      input.overwriteReason.trim().length < 5)
  ) {
    await recordDeniedApply(
      "Tentativa de sobrescrever dado confirmado sem autorização explícita e justificativa.",
      "AI_OVERWRITE_CONFIRMATION_REQUIRED",
    );
    throw new AuthError(
      409,
      "Sobrescrever dado confirmado exige autorização explícita (allowOverwriteConfirmedData) e justificativa.",
      "AI_OVERWRITE_CONFIRMATION_REQUIRED",
    );
  }

  if (
    existing.requiresCommercialConfirmation &&
    (!input.commercialActionConfirmed ||
      !input.confirmationSummary ||
      input.confirmationSummary.trim().length < 5)
  ) {
    await recordDeniedApply(
      "Ação comercial exige confirmação explícita e resumo da decisão.",
      "AI_COMMERCIAL_CONFIRMATION_REQUIRED",
    );
    throw new AuthError(
      409,
      "Ações comerciais exigem confirmação explícita (commercialActionConfirmed) e resumo da decisão.",
      "AI_COMMERCIAL_CONFIRMATION_REQUIRED",
    );
  }

  const snapshot = existing.suggestedPayload;
  try {
    assertNoInventedFacts(snapshot);
  } catch (err) {
    await recordDeniedApply(
      "Snapshot contém campos comerciais ou fiscais protegidos.",
      "AI_PROTECTED_FACT_FORBIDDEN",
    );
    throw err;
  }

  const [updated] = await getDb().transaction(async (tx) => {
    const rows = await tx
      .update(aiSuggestions)
      .set({
        reviewStatus: "APPLIED",
        appliedByUserId: tenant.userId,
        appliedAt: now,
        appliedSnapshot: snapshot,
        updatedAt: now,
      })
      .where(
        and(
          eq(aiSuggestions.id, existing.id),
          eq(aiSuggestions.organizationId, tenant.organizationId),
          eq(aiSuggestions.reviewStatus, "APPROVED"),
        ),
      )
      .returning();

    if (rows.length === 0) {
      throw new AuthError(
        409,
        "A sugestão já foi aplicada ou alterada.",
        "AI_SUGGESTION_APPROVAL_REQUIRED",
      );
    }

    const combinedReason =
      [input.confirmationSummary?.trim(), input.overwriteReason?.trim()]
        .filter(Boolean)
        .join(" | ") || null;

    await tx.insert(aiSuggestionEvents).values({
      suggestionId: existing.id,
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      eventType: "APPLIED",
      fromStatus: "APPROVED",
      toStatus: "APPLIED",
      reason: combinedReason,
      metadata: {
        overwritesConfirmedData: input.overwritesConfirmedData,
        overwriteReason: input.overwriteReason?.trim() ?? null,
        requiresCommercialConfirmation: existing.requiresCommercialConfirmation,
        commercialActionConfirmed: input.commercialActionConfirmed,
        confirmationSummary: input.confirmationSummary?.trim() ?? null,
      },
      createdAt: now,
    });

    await recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actorUserId: tenant.userId,
      action: "ai.suggestion.applied",
      entityType: "ai_suggestion",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        targetDomain: existing.targetDomain,
        targetEntityType: existing.targetEntityType,
        targetEntityId: existing.targetEntityId,
        overwritesConfirmedData: input.overwritesConfirmedData,
        overwriteReason: input.overwriteReason?.trim() ?? null,
        commercialActionConfirmed: input.commercialActionConfirmed,
        confirmationSummary: input.confirmationSummary?.trim() ?? null,
        reviewedByUserId: existing.reviewedByUserId,
      },
      createdAt: now,
    });

    return rows;
  });

  return { suggestion: formatSuggestionView(updated) };
}

export async function listAdminAiSuggestions(
  filter: ListAiSuggestionsFilter & { organizationId?: string } = {},
): Promise<{ suggestions: AiSuggestionView[] }> {
  const now = new Date();
  const conditions: SQL[] = [];
  if (filter.organizationId) {
    conditions.push(eq(aiSuggestions.organizationId, filter.organizationId));
  }
  if (filter.reviewStatus === "EXPIRED") {
    conditions.push(
      or(
        eq(aiSuggestions.reviewStatus, "EXPIRED"),
        and(
          ne(aiSuggestions.reviewStatus, "APPLIED"),
          lte(aiSuggestions.retainUntil, now),
        ),
      )!,
    );
  } else if (filter.reviewStatus) {
    conditions.push(eq(aiSuggestions.reviewStatus, filter.reviewStatus));
    if (filter.reviewStatus !== "APPLIED") {
      conditions.push(gt(aiSuggestions.retainUntil, now));
    }
  }
  if (filter.targetDomain) {
    conditions.push(eq(aiSuggestions.targetDomain, filter.targetDomain));
  }
  if (filter.targetEntityType) {
    conditions.push(
      eq(aiSuggestions.targetEntityType, filter.targetEntityType),
    );
  }
  if (filter.targetEntityId) {
    conditions.push(eq(aiSuggestions.targetEntityId, filter.targetEntityId));
  }

  const rows = await getDb()
    .select()
    .from(aiSuggestions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(aiSuggestions.createdAt))
    .limit(filter.limit ?? 50);

  return { suggestions: rows.map((row) => formatSuggestionView(row, now)) };
}
