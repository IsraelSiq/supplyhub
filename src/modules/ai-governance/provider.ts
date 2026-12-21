import type { aiSuggestionDomain, aiSuggestionOrigin } from "@/db/schema";

export type AiSuggestionDomain = (typeof aiSuggestionDomain.enumValues)[number];
export type AiSuggestionOrigin = (typeof aiSuggestionOrigin.enumValues)[number];

export type AiProviderRequest = {
  organizationId: string;
  targetDomain: AiSuggestionDomain;
  targetEntityType: string;
  targetEntityId?: string | null;
  minimizedInput: Record<string, unknown>;
  correlationId: string;
};

export type AiProviderResult =
  | {
      status: "OK";
      provider: string;
      modelName: string;
      modelVersion: string;
      origin: AiSuggestionOrigin;
      confidenceScore: number;
      suggestedPayload: Record<string, unknown>;
      rationale?: string;
      groundedSources?: string[];
    }
  | {
      status: "UNAVAILABLE";
      provider: string;
      modelName?: string;
      modelVersion?: string;
      errorCode: string;
      errorMessage: string;
    };

export interface AiSuggestionProvider {
  readonly name: string;
  generate(request: AiProviderRequest): Promise<AiProviderResult>;
}

// Default provider-agnostic placeholder until Phase 4 connects a real model.
// Never fakes a successful suggestion when no provider is configured.
export const unconfiguredAiProvider: AiSuggestionProvider = {
  name: "unconfigured",
  async generate() {
    return {
      status: "UNAVAILABLE",
      provider: "unconfigured",
      modelName: "none",
      modelVersion: "0",
      errorCode: "AI_PROVIDER_NOT_CONFIGURED",
      errorMessage:
        "Nenhum provedor de IA está configurado para esta etapa. Nenhuma sugestão foi gerada.",
    };
  },
};
