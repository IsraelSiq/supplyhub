export type PriceTier = {
  minQuantity: number;
  maxQuantity: number | null;
  unitPriceCents: number;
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
