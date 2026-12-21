import { describe, expect, it } from "vitest";
import {
  computePriceHistorySummary,
  isSnapshotExpired,
  labelUnavailableComponents,
  type PriceHistoryEntry,
} from "./types";

function makeEntry(
  overrides: Partial<PriceHistoryEntry> = {},
): PriceHistoryEntry {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    productId: "00000000-0000-0000-0000-000000000010",
    source: "PUBLIC_OFFER",
    sourceLabel: "Preço público",
    visibility: "PUBLIC",
    status: "ACTIVE",
    isExpired: false,
    currency: "BRL",
    unitPriceCents: 5000,
    normalizedUnitPriceCents: 50,
    baseUnit: "UN",
    packUnit: "CX",
    packQuantity: 100,
    packLabel: "cx c/ 100 un",
    quantity: 1,
    freightType: null,
    freightCents: null,
    taxesIncluded: null,
    unavailableComponents: ["taxes", "freight"],
    unavailableComponentLabels: [
      "Impostos não informados",
      "Frete não incluso / a combinar",
    ],
    observedAt: "2026-12-20T12:00:00.000Z",
    validUntil: "2027-01-20T12:00:00.000Z",
    supplierOrganizationId: null,
    supplierName: "Fornecedor A",
    offerId: null,
    quoteId: null,
    purchaseOrderId: null,
    ...overrides,
  };
}

describe("price history helpers", () => {
  it("detects expired snapshots deterministically", () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    expect(isSnapshotExpired(null, now)).toBe(false);
    expect(isSnapshotExpired("2026-12-21T12:00:00.000Z", now)).toBe(false);
    expect(isSnapshotExpired("2026-12-21T11:59:59.000Z", now)).toBe(true);
    expect(isSnapshotExpired("2026-12-22T00:00:00.000Z", now)).toBe(false);
  });

  it("deduplicates and translates unavailable components", () => {
    expect(
      labelUnavailableComponents(["taxes", "freight", "taxes", "custom"]),
    ).toEqual([
      "Impostos não informados",
      "Frete não incluso / a combinar",
      "custom",
    ]);
  });

  it("computes source stats and trend using only active snapshots", () => {
    const entries: PriceHistoryEntry[] = [
      makeEntry({
        id: "newest",
        source: "PURCHASED_ORDER",
        sourceLabel: "Preço comprado",
        visibility: "TENANT_PRIVATE",
        normalizedUnitPriceCents: 60,
        unavailableComponents: ["taxes"],
        observedAt: "2026-12-21T10:00:00.000Z",
        validUntil: null,
      }),
      makeEntry({
        id: "expired-quote",
        source: "OWN_QUOTE",
        sourceLabel: "Cotação própria",
        visibility: "TENANT_PRIVATE",
        status: "EXPIRED",
        isExpired: true,
        normalizedUnitPriceCents: 20,
        unavailableComponents: ["taxes"],
        observedAt: "2026-12-15T10:00:00.000Z",
      }),
      makeEntry({
        id: "oldest-public",
        source: "PUBLIC_OFFER",
        normalizedUnitPriceCents: 50,
        unavailableComponents: ["taxes", "freight"],
        observedAt: "2026-12-10T10:00:00.000Z",
      }),
    ];

    const summary = computePriceHistorySummary("UN", entries);
    expect(summary.totalCount).toBe(3);
    expect(summary.activeCount).toBe(2);
    expect(summary.expiredCount).toBe(1);
    expect(summary.minActiveNormalizedUnitPriceCents).toBe(50);
    expect(summary.maxActiveNormalizedUnitPriceCents).toBe(60);
    expect(summary.trendPercent).toBe(20);
    expect(summary.bySource.PUBLIC_OFFER.latestNormalizedUnitPriceCents).toBe(
      50,
    );
    expect(summary.bySource.OWN_QUOTE.expiredCount).toBe(1);
    expect(
      summary.bySource.OWN_QUOTE.latestNormalizedUnitPriceCents,
    ).toBeNull();
    expect(
      summary.bySource.PURCHASED_ORDER.latestNormalizedUnitPriceCents,
    ).toBe(60);
    expect(summary.unavailableComponents).toEqual(["taxes", "freight"]);
  });

  it("returns null trend when active entries only represent simultaneous offer tiers", () => {
    const sameInstant = "2026-12-21T10:00:00.000Z";
    const summary = computePriceHistorySummary("UN", [
      makeEntry({
        id: "tier-10",
        quantity: 10,
        normalizedUnitPriceCents: 45,
        observedAt: sameInstant,
      }),
      makeEntry({
        id: "base-1",
        quantity: 1,
        normalizedUnitPriceCents: 50,
        observedAt: sameInstant,
      }),
    ]);

    expect(summary.trendPercent).toBeNull();
  });

  it("ignores snapshots with incompatible base units in summary price metrics and trend", () => {
    const summary = computePriceHistorySummary("KG", [
      makeEntry({
        id: "new-kg",
        baseUnit: "KG",
        normalizedUnitPriceCents: 1200,
        observedAt: "2026-12-21T10:00:00.000Z",
      }),
      makeEntry({
        id: "old-g",
        baseUnit: "G",
        normalizedUnitPriceCents: 2,
        observedAt: "2026-12-10T10:00:00.000Z",
      }),
    ]);

    expect(summary.minActiveNormalizedUnitPriceCents).toBe(1200);
    expect(summary.maxActiveNormalizedUnitPriceCents).toBe(1200);
    expect(summary.bySource.PUBLIC_OFFER.latestNormalizedUnitPriceCents).toBe(
      1200,
    );
    expect(summary.trendPercent).toBeNull();
  });
});
