import { z } from "zod";
import {
  aiReviewStatus,
  aiSuggestionDomain,
  aiSuggestionOrigin,
} from "@/db/schema";

const entityTypeSchema = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/, "Tipo de entidade inválido.");

const baseCreateFields = {
  targetDomain: z.enum(aiSuggestionDomain.enumValues),
  targetEntityType: entityTypeSchema,
  targetEntityId: z.string().uuid().optional().nullable(),
  requiresCommercialConfirmation: z.boolean().optional(),
  rawInput: z.record(z.string(), z.unknown()).default({}),
};

export const createAiSuggestionInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("provider"),
    ...baseCreateFields,
  }),
  z.object({
    mode: z.literal("ingest"),
    ...baseCreateFields,
    origin: z.enum(aiSuggestionOrigin.enumValues).default("AI_GENERATED"),
    provider: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(
        (value) => {
          const base = value.startsWith("client-declared:")
            ? value.slice("client-declared:".length).trim()
            : value;
          return base.length >= 1 && base.length <= 64;
        },
        {
          message:
            "Identificador do provedor deve ter entre 1 e 64 caracteres (desconsiderando o prefixo client-declared:).",
        },
      ),
    modelName: z.string().trim().min(1).max(120),
    modelVersion: z.string().trim().min(1).max(80),
    confidenceScore: z.number().min(0).max(1),
    suggestedPayload: z.record(z.string(), z.unknown()),
    rationale: z.string().trim().max(2000).optional(),
    groundedSources: z
      .array(z.string().trim().min(1).max(200))
      .max(20)
      .optional(),
  }),
]);

export type CreateAiSuggestionInput = z.infer<typeof createAiSuggestionInput>;

export const reviewAiSuggestionInput = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    reviewNotes: z.string().trim().max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.decision === "REJECT" &&
      (!data.reviewNotes || data.reviewNotes.length < 5)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["reviewNotes"],
        message: "Informe o motivo da rejeição (mínimo de 5 caracteres).",
      });
    }
  });

export type ReviewAiSuggestionInput = z.infer<typeof reviewAiSuggestionInput>;

export const applyAiSuggestionInput = z.object({
  explicitConfirmation: z.literal(true, {
    message: "Confirmação explícita é obrigatória para aplicar a sugestão.",
  }),
  overwritesConfirmedData: z.boolean().default(false),
  allowOverwriteConfirmedData: z.boolean().default(false),
  overwriteReason: z.string().trim().max(500).optional(),
  commercialActionConfirmed: z.boolean().default(false),
  confirmationSummary: z.string().trim().max(500).optional(),
});

export type ApplyAiSuggestionInput = z.infer<typeof applyAiSuggestionInput>;

export const listAiSuggestionsFilter = z.object({
  reviewStatus: z.enum(aiReviewStatus.enumValues).optional(),
  targetDomain: z.enum(aiSuggestionDomain.enumValues).optional(),
  targetEntityType: entityTypeSchema.optional(),
  targetEntityId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type ListAiSuggestionsFilter = z.infer<typeof listAiSuggestionsFilter>;
