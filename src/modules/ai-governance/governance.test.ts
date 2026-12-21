import { describe, expect, it } from "vitest";
import {
  assertNoInventedFacts,
  detectProtectedFactViolations,
} from "./guardrails";
import { minimizePromptInput } from "./minimization";
import {
  AI_CONFIDENCE_THRESHOLDS,
  classifyConfidenceBand,
  computeAiSuggestionRetainUntil,
  DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
  getAiGovernancePolicy,
  getAiSuggestionRetentionDays,
} from "./policy";
import { unconfiguredAiProvider } from "./provider";
import {
  applyAiSuggestionInput,
  createAiSuggestionInput,
  reviewAiSuggestionInput,
} from "./validation";

describe("AI governance policy", () => {
  it("resolves retention days with safe bounds and provisional defaults", () => {
    expect(getAiSuggestionRetentionDays(undefined)).toBe(
      DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
    );
    expect(getAiSuggestionRetentionDays("2")).toBe(
      DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
    );
    expect(getAiSuggestionRetentionDays("999")).toBe(
      DEFAULT_AI_SUGGESTION_RETENTION_DAYS,
    );
    expect(getAiSuggestionRetentionDays("45")).toBe(45);

    const base = new Date("2026-01-01T00:00:00.000Z");
    expect(computeAiSuggestionRetainUntil(base, 30).toISOString()).toBe(
      "2026-01-31T00:00:00.000Z",
    );
  });

  it("classifies confidence scores into bands accurately", () => {
    expect(classifyConfidenceBand(null)).toBe("NONE");
    expect(classifyConfidenceBand(undefined)).toBe("NONE");
    expect(classifyConfidenceBand(0.499)).toBe("LOW");
    expect(classifyConfidenceBand(AI_CONFIDENCE_THRESHOLDS.MEDIUM)).toBe(
      "MEDIUM",
    );
    expect(classifyConfidenceBand(0.799)).toBe("MEDIUM");
    expect(classifyConfidenceBand(AI_CONFIDENCE_THRESHOLDS.HIGH)).toBe("HIGH");
    expect(classifyConfidenceBand(1)).toBe("HIGH");
  });

  it("exposes provider-agnostic governance rules", () => {
    const policy = getAiGovernancePolicy();
    expect(policy.providerAgnostic).toBe(true);
    expect(policy.defaultProvider).toBe("unconfigured");
    expect(policy.promptPayloadRetention).toBe(
      "HASH_AND_REDACTED_SUMMARY_ONLY",
    );
    expect(policy.rules.neverOverwriteConfirmedWithoutApproval).toBe(true);
    expect(policy.rules.forbidInventedCommercialOrFiscalFacts).toBe(true);
    expect(policy.rules.noFakeSuccessOnLowConfidenceOrOutage).toBe(true);
  });
});

describe("AI prompt data minimization", () => {
  it("strips PII, secrets and third-party commercial fields and redacts inline values", () => {
    const result = minimizePromptInput({
      productTitle: "Seringa 10ml estéril",
      notes:
        "Contato joao@clinica.com.br CPF 123.456.789-00 Bearer secretToken123",
      email: "buyer@empresa.com.br",
      cnpj: "12.345.678/0001-99",
      api_key: "sk-live-secret",
      third_party_quote: { value: 999 },
      competitor_price: 500,
    });

    expect(result.minimizedInput).toEqual({
      productTitle: "Seringa 10ml estéril",
      notes: "Contato [REDACTED] CPF [REDACTED] [REDACTED]",
    });
    expect(result.minimizedFields).toEqual(["notes", "productTitle"]);
    expect(result.strippedFields).toEqual(
      expect.arrayContaining([
        "api_key",
        "cnpj",
        "competitor_price",
        "email",
        "third_party_quote",
      ]),
    );
    expect(result.inputHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("computes deterministic inputHash regardless of object key order", () => {
    const a = minimizePromptInput({ alpha: "1", beta: "2" });
    const b = minimizePromptInput({ beta: "2", alpha: "1" });
    expect(a.inputHash).toBe(b.inputHash);
  });

  it("redacts sensitive PII embedded inside object keys", () => {
    const result = minimizePromptInput({
      "user@clinica.com.br": "valor",
      nested: { "123.456.789-00": "dado" },
    });
    expect(result.minimizedInput).toEqual({ nested: {} });
    expect(result.strippedFields.join(",")).not.toContain(
      "user@clinica.com.br",
    );
    expect(result.strippedFields.join(",")).not.toContain("123.456.789-00");
    expect(result.strippedFields).toEqual(
      expect.arrayContaining(["[REDACTED_KEY]", "nested.[REDACTED_KEY]"]),
    );
  });
});

describe("Protected factual guardrails", () => {
  it("blocks invented price, stock, fiscal code and confirmed specification fields", () => {
    const violations = detectProtectedFactViolations({
      suggestedDescription: "Descrição segura",
      unit_price_cents: 1299,
      nested: {
        estoque: 50,
        ncm: "9018.31.11",
        technical_specs: { volume: "10ml" },
      },
    });
    const categories = violations.map((v) => v.category);
    expect(categories).toEqual(
      expect.arrayContaining([
        "PRICE",
        "STOCK",
        "FISCAL_CODE",
        "CONFIRMED_SPEC",
      ]),
    );
    expect(() => assertNoInventedFacts({ unitPriceCents: 1000 })).toThrowError(
      /fatos comerciais\/fiscais protegidos/,
    );
  });

  it("blocks gtinEan camelCase keys and inline prices, fiscal codes and stock claims", () => {
    expect(detectProtectedFactViolations({ gtinEan: "7891234567890" })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "FISCAL_CODE",
          fieldPath: "gtinEan",
        }),
      ]),
    );
    const inlineViolations = detectProtectedFactViolations({
      suggestedDescription:
        "Luva cirúrgica por R$ 49,90, NCM 3926.20.00, 120 unidades em estoque.",
      note: "Disponíveis: 120 seringas",
    });
    expect(inlineViolations.map((v) => v.category)).toEqual(
      expect.arrayContaining(["PRICE", "FISCAL_CODE", "STOCK"]),
    );
    expect(
      detectProtectedFactViolations({ note: "Disponíveis: 120 seringas" }),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: "STOCK", fieldPath: "note" }),
      ]),
    );
    for (const stockClaim of [
      "Quantidade: 20 disponíveis para pronta entrega.",
      "20 seringas disponíveis",
      "3 volumes disponíveis para retirada hoje",
      "Produto a pronta entrega para envio imediato.",
      "Qtd: 15",
    ]) {
      expect(
        detectProtectedFactViolations({ suggestedDescription: stockClaim }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            category: "STOCK",
            fieldPath: "suggestedDescription",
          }),
        ]),
      );
    }
  });

  it("allows non-factual descriptive suggestions including service hours", () => {
    expect(() =>
      assertNoInventedFacts({
        suggestedDescription:
          "Seringa descartável indicada para uso clínico geral. 3 tamanhos disponíveis e 2 cores disponíveis. Atendimento disponível 24 horas por dia, suporte disponível 24x7 e 24/7.",
        suggestedAliases: ["seringa 10ml", "seringa descartavel"],
        categorySlug: "descartaveis-clinicos",
      }),
    ).not.toThrow();
  });
});

describe("Default provider and validation schemas", () => {
  it("reports UNAVAILABLE without faking success when unconfigured", async () => {
    const res = await unconfiguredAiProvider.generate({
      organizationId: "00000000-0000-0000-0000-000000000001",
      targetDomain: "CATALOG_DESCRIPTION",
      targetEntityType: "canonical_product",
      minimizedInput: { title: "Luva nitrílica" },
      correlationId: "corr-1",
    });
    expect(res.status).toBe("UNAVAILABLE");
    if (res.status === "UNAVAILABLE") {
      expect(res.errorCode).toBe("AI_PROVIDER_NOT_CONFIGURED");
    }
  });

  it("requires rejection reason and explicit confirmation on apply", () => {
    expect(
      reviewAiSuggestionInput.safeParse({
        decision: "REJECT",
        reviewNotes: "no",
      }).success,
    ).toBe(false);
    expect(
      reviewAiSuggestionInput.safeParse({
        decision: "REJECT",
        reviewNotes: "Descrição fora do padrão do catálogo.",
      }).success,
    ).toBe(true);
    expect(
      applyAiSuggestionInput.safeParse({ explicitConfirmation: false }).success,
    ).toBe(false);
    expect(
      createAiSuggestionInput.safeParse({
        mode: "provider",
        targetDomain: "CATALOG_DESCRIPTION",
        targetEntityType: "canonical_product",
      }).success,
    ).toBe(true);
    const maxProvider = "p".repeat(64);
    expect(
      createAiSuggestionInput.safeParse({
        mode: "ingest",
        targetDomain: "CATALOG_DESCRIPTION",
        targetEntityType: "canonical_product",
        provider: `client-declared:${maxProvider}`,
        modelName: "m1",
        modelVersion: "1.0",
        confidenceScore: 0.9,
        suggestedPayload: { note: "ok" },
      }).success,
    ).toBe(true);
    expect(
      createAiSuggestionInput.safeParse({
        mode: "ingest",
        targetDomain: "CATALOG_DESCRIPTION",
        targetEntityType: "canonical_product",
        provider: "p".repeat(65),
        modelName: "m1",
        modelVersion: "1.0",
        confidenceScore: 0.9,
        suggestedPayload: { note: "ok" },
      }).success,
    ).toBe(false);
  });
});
