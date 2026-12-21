import type { BaseUnit } from "@/modules/catalog/units";

export const PRICE_SNAPSHOT_SOURCES = [
  "PUBLIC_OFFER",
  "OWN_QUOTE",
  "PURCHASED_ORDER",
] as const;
export type PriceSnapshotSource = (typeof PRICE_SNAPSHOT_SOURCES)[number];

export const PRICE_SNAPSHOT_VISIBILITIES = [
  "PUBLIC",
  "TENANT_PRIVATE",
] as const;
export type PriceSnapshotVisibility =
  (typeof PRICE_SNAPSHOT_VISIBILITIES)[number];

export const PRICE_SNAPSHOT_STATUSES = ["ACTIVE", "EXPIRED"] as const;
export type PriceSnapshotStatus = (typeof PRICE_SNAPSHOT_STATUSES)[number];

export const UNAVAILABLE_PRICE_COMPONENTS = [
  "taxes",
  "freight",
  "payment_discount",
] as const;
export type UnavailablePriceComponent =
  (typeof UNAVAILABLE_PRICE_COMPONENTS)[number];

export const PRICE_SNAPSHOT_SOURCE_LABELS: Record<PriceSnapshotSource, string> =
  {
    PUBLIC_OFFER: "Preço público",
    OWN_QUOTE: "Cotação própria",
    PURCHASED_ORDER: "Preço comprado",
  };

export const UNAVAILABLE_COMPONENT_LABELS: Record<string, string> = {
  taxes: "Impostos não informados",
  freight: "Frete não incluso / a combinar",
  payment_discount: "Condição de pagamento não aplicada",
};

export const DEFAULT_PUBLIC_OFFER_VALIDITY_DAYS = 30;

export type PriceHistoryEntry = {
  id: string;
  productId: string;
  source: PriceSnapshotSource;
  sourceLabel: string;
  visibility: PriceSnapshotVisibility;
  status: PriceSnapshotStatus;
  isExpired: boolean;
  currency: string;
  unitPriceCents: number;
  normalizedUnitPriceCents: number;
  baseUnit: BaseUnit;
  packUnit: string;
  packQuantity: number;
  packLabel: string;
  quantity: number;
  freightType: "CIF" | "FIXED" | "FOB" | null;
  freightCents: number | null;
  taxesIncluded: boolean | null;
  unavailableComponents: string[];
  unavailableComponentLabels: string[];
  observedAt: string;
  validUntil: string | null;
  supplierOrganizationId: string | null;
  supplierName: string | null;
  offerId: string | null;
  quoteId: string | null;
  purchaseOrderId: string | null;
};

export type PriceHistorySourceStats = {
  count: number;
  activeCount: number;
  expiredCount: number;
  latestNormalizedUnitPriceCents: number | null;
  minNormalizedUnitPriceCents: number | null;
  maxNormalizedUnitPriceCents: number | null;
};

export type PriceHistorySummary = {
  baseUnit: BaseUnit;
  totalCount: number;
  activeCount: number;
  expiredCount: number;
  bySource: Record<PriceSnapshotSource, PriceHistorySourceStats>;
  minActiveNormalizedUnitPriceCents: number | null;
  maxActiveNormalizedUnitPriceCents: number | null;
  trendPercent: number | null;
  unavailableComponents: string[];
  unavailableComponentLabels: string[];
};

export type ProductPriceHistoryResponse = {
  product: {
    id: string;
    name: string;
    baseUnit: BaseUnit;
  };
  scope: "tenant";
  summary: PriceHistorySummary;
  entries: PriceHistoryEntry[];
};

export function labelUnavailableComponents(
  components: readonly string[],
): string[] {
  const unique = Array.from(new Set(components));
  return unique.map((code) => UNAVAILABLE_COMPONENT_LABELS[code] ?? code);
}

export function isSnapshotExpired(
  validUntil: Date | string | null,
  now: Date = new Date(),
): boolean {
  if (!validUntil) return false;
  const date = validUntil instanceof Date ? validUntil : new Date(validUntil);
  return date.getTime() < now.getTime();
}

export function computePriceHistorySummary(
  baseUnit: BaseUnit,
  entries: readonly PriceHistoryEntry[],
): PriceHistorySummary {
  const emptyStats = (): PriceHistorySourceStats => ({
    count: 0,
    activeCount: 0,
    expiredCount: 0,
    latestNormalizedUnitPriceCents: null,
    minNormalizedUnitPriceCents: null,
    maxNormalizedUnitPriceCents: null,
  });

  const bySource: Record<PriceSnapshotSource, PriceHistorySourceStats> = {
    PUBLIC_OFFER: emptyStats(),
    OWN_QUOTE: emptyStats(),
    PURCHASED_ORDER: emptyStats(),
  };

  let activeCount = 0;
  let expiredCount = 0;
  let minActive: number | null = null;
  let maxActive: number | null = null;
  const unavailableSet = new Set<string>();

  // Entries are expected newest-first (observedAt DESC).
  for (const entry of entries) {
    const bucket = bySource[entry.source];
    bucket.count += 1;
    for (const component of entry.unavailableComponents) {
      unavailableSet.add(component);
    }

    if (entry.isExpired) {
      expiredCount += 1;
      bucket.expiredCount += 1;
      continue;
    }

    activeCount += 1;
    bucket.activeCount += 1;

    // Never mix normalized prices from incompatible base units (e.g. if the
    // product's baseUnit was edited by an admin after older snapshots).
    if (entry.baseUnit !== baseUnit) {
      continue;
    }

    const price = entry.normalizedUnitPriceCents;

    if (bucket.latestNormalizedUnitPriceCents === null) {
      bucket.latestNormalizedUnitPriceCents = price;
    }
    bucket.minNormalizedUnitPriceCents =
      bucket.minNormalizedUnitPriceCents === null
        ? price
        : Math.min(bucket.minNormalizedUnitPriceCents, price);
    bucket.maxNormalizedUnitPriceCents =
      bucket.maxNormalizedUnitPriceCents === null
        ? price
        : Math.max(bucket.maxNormalizedUnitPriceCents, price);

    minActive = minActive === null ? price : Math.min(minActive, price);
    maxActive = maxActive === null ? price : Math.max(maxActive, price);
  }

  // Compute trend across active entries with distinct observation timestamps,
  // collapsing simultaneous entries (e.g. tiers of the same offer) to their
  // baseline (lowest-quantity) snapshot so tiers never fabricate a time trend.
  const activeEntries = entries.filter(
    (entry) => !entry.isExpired && entry.baseUnit === baseUnit,
  );
  const representativeByTimestamp = new Map<string, PriceHistoryEntry>();
  for (const entry of activeEntries) {
    const existing = representativeByTimestamp.get(entry.observedAt);
    if (!existing || entry.quantity < existing.quantity) {
      representativeByTimestamp.set(entry.observedAt, entry);
    }
  }
  const timeSeries = Array.from(representativeByTimestamp.values());
  let trendPercent: number | null = null;
  if (timeSeries.length >= 2) {
    const newest = timeSeries[0].normalizedUnitPriceCents;
    const oldest =
      timeSeries[timeSeries.length - 1].normalizedUnitPriceCents;
    if (oldest > 0) {
      trendPercent = Math.round(((newest - oldest) / oldest) * 10_000) / 100;
    }
  }

  const unavailableComponents = Array.from(unavailableSet);
  return {
    baseUnit,
    totalCount: entries.length,
    activeCount,
    expiredCount,
    bySource,
    minActiveNormalizedUnitPriceCents: minActive,
    maxActiveNormalizedUnitPriceCents: maxActive,
    trendPercent,
    unavailableComponents,
    unavailableComponentLabels: labelUnavailableComponents(
      unavailableComponents,
    ),
  };
}
