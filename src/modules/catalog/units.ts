export const BASE_UNITS = ["UN", "ML", "G", "KG", "M"] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export const BASE_UNIT_LABELS: Record<BaseUnit, string> = {
  UN: "unidade",
  ML: "mililitro",
  G: "grama",
  KG: "quilo",
  M: "metro",
};

/**
 * Price per base unit for a pack, e.g. "cx c/ 100 un" at R$ 50,00 -> 50 cents/UN.
 * Keeps sub-cent precision so packs of different sizes compare fairly.
 */
export function normalizeUnitPriceCents(
  packPriceCents: number,
  packQuantity: number,
): number {
  if (!Number.isFinite(packPriceCents) || packPriceCents < 0) {
    throw new RangeError("packPriceCents must be a non-negative number");
  }
  if (!Number.isFinite(packQuantity) || packQuantity <= 0) {
    throw new RangeError("packQuantity must be greater than zero");
  }
  return Math.round((packPriceCents / packQuantity) * 10_000) / 10_000;
}

export function formatPackLabel(
  packUnit: string,
  packQuantity: number,
  baseUnit: BaseUnit,
): string {
  if (packQuantity === 1 && packUnit.toUpperCase() === baseUnit)
    return baseUnit.toLowerCase();
  return `${packUnit.toLowerCase()} c/ ${packQuantity} ${baseUnit.toLowerCase()}`;
}
