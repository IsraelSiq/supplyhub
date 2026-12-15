import { normalizeUnitPriceCents } from "./units";

export type PriceTier = {
  minQuantity: number;
  maxQuantity: number | null;
  unitPriceCents: number;
};

export type NormalizedPriceTier = PriceTier & {
  normalizedUnitPriceCents: number;
};

/** Unit price for a quantity given volume tiers (e.g. 1-9, 10-49, 50+). */
export function priceForQuantity(
  tiers: PriceTier[],
  quantity: number,
): number | null {
  const match = [...tiers]
    .sort((a, b) => b.minQuantity - a.minQuantity)
    .find(
      (t) =>
        quantity >= t.minQuantity &&
        (t.maxQuantity === null || quantity <= t.maxQuantity),
    );
  return match ? match.unitPriceCents : null;
}

/**
 * Validates that volume discount tiers are well-formed and non-overlapping.
 * Returns an array of human-readable PT-BR validation error messages.
 */
export function validatePriceTiers(tiers: readonly PriceTier[]): string[] {
  const errors: string[] = [];
  if (tiers.length === 0) return errors;

  const sorted = [...tiers].sort((a, b) => a.minQuantity - b.minQuantity);

  for (let i = 0; i < sorted.length; i++) {
    const tier = sorted[i];
    if (!Number.isInteger(tier.minQuantity) || tier.minQuantity < 1) {
      errors.push(
        `Faixa ${i + 1}: quantidade mínima deve ser um inteiro >= 1.`,
      );
    }
    if (
      tier.maxQuantity !== null &&
      (!Number.isInteger(tier.maxQuantity) ||
        tier.maxQuantity < tier.minQuantity)
    ) {
      errors.push(
        `Faixa ${i + 1}: quantidade máxima deve ser >= quantidade mínima.`,
      );
    }
    if (!Number.isInteger(tier.unitPriceCents) || tier.unitPriceCents < 0) {
      errors.push(`Faixa ${i + 1}: preço deve ser >= 0 centavos.`);
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      if (prev.minQuantity === tier.minQuantity) {
        errors.push(
          `Faixas com quantidade mínima duplicada (${tier.minQuantity}).`,
        );
      } else if (
        prev.maxQuantity === null ||
        prev.maxQuantity >= tier.minQuantity
      ) {
        errors.push(
          `Faixas sobrepostas entre ${prev.minQuantity}-${prev.maxQuantity ?? "+"} e ${tier.minQuantity}-${tier.maxQuantity ?? "+"}.`,
        );
      }
    }
  }

  return errors;
}

/** Sorts tiers ascending and computes normalized price per base unit. */
export function normalizePriceTiers(
  tiers: readonly PriceTier[],
  packQuantity: number,
): NormalizedPriceTier[] {
  return [...tiers]
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .map((tier) => ({
      ...tier,
      normalizedUnitPriceCents: normalizeUnitPriceCents(
        tier.unitPriceCents,
        packQuantity,
      ),
    }));
}
