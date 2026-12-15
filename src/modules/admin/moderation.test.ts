import { describe, expect, it } from "vitest";
import { verificationStatus } from "./moderation";
import { supplierUsage } from "./plans";

const docs = (counts: Partial<Record<string, number>> = {}) => ({
  PENDING: 0,
  APPROVED: 0,
  REJECTED: 0,
  EXPIRED: 0,
  ...counts,
});

describe("verificationStatus", () => {
  it("prioriza o status de moderação da empresa", () => {
    expect(verificationStatus("SUSPENDED", docs({ APPROVED: 2 })).tone).toBe(
      "danger",
    );
    expect(verificationStatus("PENDING", docs()).label).toBe(
      "Aguardando moderação",
    );
  });

  it("resume os documentos de empresas ativas", () => {
    expect(verificationStatus("ACTIVE", docs()).label).toBe(
      "Aprovada sem documentos",
    );
    expect(
      verificationStatus("ACTIVE", docs({ PENDING: 1, APPROVED: 1 })).label,
    ).toBe("Documentos em análise");
    expect(verificationStatus("ACTIVE", docs({ APPROVED: 1 })).tone).toBe(
      "success",
    );
    expect(verificationStatus("ACTIVE", docs({ EXPIRED: 1 })).tone).toBe(
      "danger",
    );
  });
});

describe("supplierUsage", () => {
  it("limita o percentual de uso do plano gratuito a 100%", () => {
    expect(supplierUsage("A", "1", 4).usagePercent).toBe(40);
    expect(supplierUsage("A", "1", 15).usagePercent).toBe(100);
  });
});
