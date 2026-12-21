const DAY_MS = 86_400_000;

export const DEFAULT_AI_SUGGESTION_RETENTION_DAYS = 90;
export const MIN_AI_SUGGESTION_RETENTION_DAYS = 7;
export const MAX_AI_SUGGESTION_RETENTION_DAYS = 365;

export const AI_CONFIDENCE_THRESHOLDS = {
  HIGH: 0.8,
  MEDIUM: 0.5,
} as const;

export type AiConfidenceBand = "HIGH" | "MEDIUM" | "LOW" | "NONE";

function parseBoundedDays(
  envValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!envValue) return fallback;
  const parsed = Number.parseInt(envValue.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function getAiSuggestionRetentionDays(
  envValue: string | undefined = process.env.AI_SUGGESTION_RETENTION_DAYS,
): number {
  return parseBoundedDays(
    envValue,
    DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
    MIN_AI_SUGGESTION_RETENTION_DAYS,
    MAX_AI_SUGGESTION_RETENTION_DAYS,
  );
}

export function computeAiSuggestionRetainUntil(
  generatedAt: Date = new Date(),
  retentionDays: number = getAiSuggestionRetentionDays(),
): Date {
  const days = parseBoundedDays(
    String(retentionDays),
    DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
    MIN_AI_SUGGESTION_RETENTION_DAYS,
    MAX_AI_SUGGESTION_RETENTION_DAYS,
  );
  return new Date(generatedAt.getTime() + days * DAY_MS);
}

export function classifyConfidenceBand(
  score: number | null | undefined,
): AiConfidenceBand {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return "NONE";
  }
  if (score >= AI_CONFIDENCE_THRESHOLDS.HIGH) return "HIGH";
  if (score >= AI_CONFIDENCE_THRESHOLDS.MEDIUM) return "MEDIUM";
  return "LOW";
}

export type AiGovernancePolicy = {
  provisional: true;
  providerAgnostic: true;
  defaultProvider: "unconfigured";
  suggestionRetentionDays: number;
  promptPayloadRetention: "HASH_AND_REDACTED_SUMMARY_ONLY";
  confidenceThresholds: typeof AI_CONFIDENCE_THRESHOLDS;
  rules: {
    neverOverwriteConfirmedWithoutApproval: true;
    forbidInventedCommercialOrFiscalFacts: true;
    requireExplicitCommercialConfirmation: true;
    noFakeSuccessOnLowConfidenceOrOutage: true;
  };
  protectedFactCategories: readonly string[];
  excludedInputCategories: readonly string[];
};

export function getAiGovernancePolicy(): AiGovernancePolicy {
  return {
    provisional: true,
    providerAgnostic: true,
    defaultProvider: "unconfigured",
    suggestionRetentionDays: getAiSuggestionRetentionDays(),
    promptPayloadRetention: "HASH_AND_REDACTED_SUMMARY_ONLY",
    confidenceThresholds: AI_CONFIDENCE_THRESHOLDS,
    rules: {
      neverOverwriteConfirmedWithoutApproval: true,
      forbidInventedCommercialOrFiscalFacts: true,
      requireExplicitCommercialConfirmation: true,
      noFakeSuccessOnLowConfidenceOrOutage: true,
    },
    protectedFactCategories: [
      "PRICE",
      "STOCK",
      "FISCAL_CODE",
      "CONFIRMED_SPEC",
    ],
    excludedInputCategories: [
      "PII (email, telefone, CPF, CNPJ, endereço, contato pessoal)",
      "Credenciais, tokens, cookies e segredos",
      "Documentos privados ou conteúdo bruto de anexos",
      "Preços, RFQs e propostas privadas de terceiros",
    ],
  };
}
