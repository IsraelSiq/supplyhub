import { describe, expect, it } from "vitest";
import {
  computeFiscalRetainUntil,
  computeLgpdDueAt,
  computeLgpdExportRetainUntil,
  DEFAULT_LGPD_EXPORT_RETENTION_DAYS,
  DEFAULT_LGPD_FISCAL_RETENTION_DAYS,
  DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS,
  getLgpdExportRetentionDays,
  getLgpdFiscalRetentionDays,
  getLgpdResponseDeadlineDays,
  getLgpdRetentionPolicy,
  LGPD_DATA_INVENTORY,
} from "./policy";
import {
  anonymizeConfirmSchema,
  createLgpdRequestSchema,
  updateLgpdRequestSchema,
} from "./validation";

describe("LGPD retention policy", () => {
  it("uses provisional defaults when env values are missing or invalid", () => {
    expect(getLgpdFiscalRetentionDays(undefined)).toBe(
      DEFAULT_LGPD_FISCAL_RETENTION_DAYS,
    );
    expect(getLgpdFiscalRetentionDays("10")).toBe(
      DEFAULT_LGPD_FISCAL_RETENTION_DAYS,
    );
    expect(getLgpdResponseDeadlineDays(undefined)).toBe(
      DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS,
    );
    expect(getLgpdResponseDeadlineDays("abc")).toBe(
      DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS,
    );
    expect(getLgpdExportRetentionDays(undefined)).toBe(
      DEFAULT_LGPD_EXPORT_RETENTION_DAYS,
    );
    expect(getLgpdExportRetentionDays("0")).toBe(
      DEFAULT_LGPD_EXPORT_RETENTION_DAYS,
    );
  });

  it("accepts valid bounded env overrides", () => {
    expect(getLgpdFiscalRetentionDays("2190")).toBe(2190);
    expect(getLgpdResponseDeadlineDays("10")).toBe(10);
    expect(getLgpdExportRetentionDays("7")).toBe(7);
  });

  it("computes response, export and fiscal deadlines deterministically", () => {
    const base = new Date("2026-01-01T00:00:00.000Z");
    expect(computeLgpdDueAt(base, 15).toISOString()).toBe(
      "2026-01-16T00:00:00.000Z",
    );
    expect(computeLgpdExportRetainUntil(base, 7).toISOString()).toBe(
      "2026-01-08T00:00:00.000Z",
    );
    expect(computeFiscalRetainUntil(base, 1825).toISOString()).toBe(
      "2030-12-31T00:00:00.000Z",
    );
  });

  it("publishes provisional policy metadata and complete data inventory", () => {
    const policy = getLgpdRetentionPolicy();
    expect(policy.provisional).toBe(true);
    expect(policy.auditRetentionDays).toBeGreaterThanOrEqual(1);
    expect(policy.fiscalRetentionDays).toBeGreaterThanOrEqual(365);
    expect(policy.responseDeadlineDays).toBeGreaterThanOrEqual(1);
    expect(LGPD_DATA_INVENTORY.length).toBeGreaterThanOrEqual(5);
    expect(
      LGPD_DATA_INVENTORY.some((entry) =>
        entry.tables.includes("purchase_orders"),
      ),
    ).toBe(true);
  });
});

describe("LGPD validation schemas", () => {
  it("validates request creation with default USER scope", () => {
    const parsed = createLgpdRequestSchema.parse({
      type: "EXPORT",
      reason: "  Portabilidade de dados  ",
    });
    expect(parsed).toEqual({
      type: "EXPORT",
      scope: "USER",
      reason: "Portabilidade de dados",
    });
  });

  it("requires explicit true confirmation for anonymization", () => {
    expect(anonymizeConfirmSchema.safeParse({ confirm: false }).success).toBe(
      false,
    );
    expect(anonymizeConfirmSchema.safeParse({ confirm: true }).success).toBe(
      true,
    );
  });

  it("validates admin status update with resolution note", () => {
    expect(
      updateLgpdRequestSchema.safeParse({
        status: "COMPLETED",
        resolutionNote: "ok",
      }).success,
    ).toBe(false);
    expect(
      updateLgpdRequestSchema.safeParse({
        status: "COMPLETED",
        resolutionNote: "Dados corrigidos conforme solicitação.",
      }).success,
    ).toBe(true);
  });
});
