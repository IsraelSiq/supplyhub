import { describe, expect, it } from "vitest";
import {
  normalizeAvailabilityQuantity,
  OFFER_AVAILABILITY_STALE_DAYS,
  resolveOfferAvailability,
} from "./availability";

describe("offer availability freshness (#57)", () => {
  const now = new Date("2026-12-21T15:00:00.000Z");

  it("treats unknown or never-updated offers as UNKNOWN and never displays 0 or available", () => {
    const view = resolveOfferAvailability({
      status: "UNKNOWN",
      quantity: 0,
      updatedAt: null,
      source: "MANUAL",
      now,
    });
    expect(view.effectiveStatus).toBe("UNKNOWN");
    expect(view.quantity).toBeNull();
    expect(view.isStale).toBe(false);
    expect(view.isFresh).toBe(false);
    expect(view.statusLabel).toBe("Disponibilidade desconhecida");
    expect(view.freshnessLabel).toBe("Disponibilidade não informada");
  });

  it("keeps availability fresh within 7 days and marks it STALE after 7 days", () => {
    const freshDate = new Date(
      now.getTime() - (OFFER_AVAILABILITY_STALE_DAYS * 24 - 1) * 60 * 60 * 1000,
    );
    const fresh = resolveOfferAvailability({
      status: "AVAILABLE",
      quantity: 40,
      updatedAt: freshDate,
      source: "MANUAL",
      now,
    });
    expect(fresh.effectiveStatus).toBe("AVAILABLE");
    expect(fresh.isStale).toBe(false);
    expect(fresh.isFresh).toBe(true);
    expect(fresh.quantity).toBe(40);
    expect(fresh.freshnessLabel).toBe("Atualizado há 6 dias");

    const staleDate = new Date(
      now.getTime() - (OFFER_AVAILABILITY_STALE_DAYS * 24 + 2) * 60 * 60 * 1000,
    );
    const stale = resolveOfferAvailability({
      status: "AVAILABLE",
      quantity: 40,
      updatedAt: staleDate,
      source: "CSV_IMPORT",
      now,
    });
    expect(stale.effectiveStatus).toBe("STALE");
    expect(stale.isStale).toBe(true);
    expect(stale.isFresh).toBe(false);
    // Stale data must never be displayed as available or as 0.
    expect(stale.quantity).toBeNull();
    expect(stale.statusLabel).toBe("Disponibilidade desatualizada");
    expect(stale.freshnessLabel).toContain("Desatualizado");
    expect(stale.sourceLabel).toBe("Importação CSV");
  });

  it("clears quantity when status is UNKNOWN or UNAVAILABLE", () => {
    expect(normalizeAvailabilityQuantity("UNKNOWN", 10)).toBeNull();
    expect(normalizeAvailabilityQuantity("UNAVAILABLE", 0)).toBeNull();
    expect(normalizeAvailabilityQuantity("LIMITED", 5)).toBe(5);
  });
});
