export const OFFER_AVAILABILITY_STATUSES = [
  "AVAILABLE",
  "LIMITED",
  "UNAVAILABLE",
  "UNKNOWN",
] as const;

export type OfferAvailabilityStatus =
  (typeof OFFER_AVAILABILITY_STATUSES)[number];

export const OFFER_AVAILABILITY_SOURCES = [
  "MANUAL",
  "CSV_IMPORT",
  "API",
] as const;

export type OfferAvailabilitySource =
  (typeof OFFER_AVAILABILITY_SOURCES)[number];

export type EffectiveOfferAvailabilityStatus =
  OfferAvailabilityStatus | "STALE";

export const OFFER_AVAILABILITY_STALE_DAYS = 7;
export const OFFER_AVAILABILITY_STALE_MS =
  OFFER_AVAILABILITY_STALE_DAYS * 24 * 60 * 60 * 1000;

export const OFFER_AVAILABILITY_STATUS_LABELS: Record<
  EffectiveOfferAvailabilityStatus,
  string
> = {
  AVAILABLE: "Disponível (informado)",
  LIMITED: "Estoque limitado (informado)",
  UNAVAILABLE: "Indisponível",
  UNKNOWN: "Disponibilidade desconhecida",
  STALE: "Disponibilidade desatualizada",
};

export const OFFER_AVAILABILITY_SOURCE_LABELS: Record<
  OfferAvailabilitySource,
  string
> = {
  MANUAL: "Atualização manual",
  CSV_IMPORT: "Importação CSV",
  API: "API",
};

export type OfferAvailabilityView = {
  status: OfferAvailabilityStatus;
  effectiveStatus: EffectiveOfferAvailabilityStatus;
  /**
   * Reported indicative quantity. Always null when status is UNKNOWN, UNAVAILABLE,
   * or STALE so stale/unknown availability is never displayed as 0 or available.
   */
  quantity: number | null;
  /**
   * Raw stored quantity for supplier editing forms only.
   */
  reportedQuantity: number | null;
  updatedAt: Date | null;
  source: OfferAvailabilitySource;
  isStale: boolean;
  isFresh: boolean;
  ageDays: number | null;
  statusLabel: string;
  freshnessLabel: string;
  sourceLabel: string;
};

export function isOfferAvailabilityStale(
  status: OfferAvailabilityStatus,
  updatedAt: Date | null,
  now: Date = new Date(),
): boolean {
  if (status === "UNKNOWN" || !updatedAt) return false;
  return now.getTime() - updatedAt.getTime() > OFFER_AVAILABILITY_STALE_MS;
}

export function formatAvailabilityFreshness(
  effectiveStatus: EffectiveOfferAvailabilityStatus,
  updatedAt: Date | null,
  now: Date = new Date(),
): { ageDays: number | null; freshnessLabel: string } {
  if (!updatedAt || effectiveStatus === "UNKNOWN") {
    return {
      ageDays: null,
      freshnessLabel: "Disponibilidade não informada",
    };
  }

  const diffMs = Math.max(0, now.getTime() - updatedAt.getTime());
  const ageHours = Math.floor(diffMs / (60 * 60 * 1000));
  const ageDays = Math.floor(diffMs / (24 * 60 * 60 * 1000));

  if (effectiveStatus === "STALE") {
    const daysLabel = ageDays === 1 ? "1 dia" : `${ageDays} dias`;
    return {
      ageDays,
      freshnessLabel: `Desatualizado · última atualização há ${daysLabel}`,
    };
  }

  if (ageHours < 1) {
    return {
      ageDays: 0,
      freshnessLabel: "Atualizado há menos de 1 hora",
    };
  }

  if (ageHours < 24) {
    const hoursLabel = ageHours === 1 ? "1 hora" : `${ageHours} horas`;
    return {
      ageDays: 0,
      freshnessLabel: `Atualizado há ${hoursLabel}`,
    };
  }

  const daysLabel = ageDays === 1 ? "1 dia" : `${ageDays} dias`;
  return {
    ageDays,
    freshnessLabel: `Atualizado há ${daysLabel}`,
  };
}

export function resolveOfferAvailability(params: {
  status: OfferAvailabilityStatus;
  quantity: number | null;
  updatedAt: Date | null;
  source: OfferAvailabilitySource;
  now?: Date;
}): OfferAvailabilityView {
  const now = params.now ?? new Date();
  const isStale = isOfferAvailabilityStale(
    params.status,
    params.updatedAt,
    now,
  );

  let effectiveStatus: EffectiveOfferAvailabilityStatus;
  if (params.status === "UNKNOWN" || !params.updatedAt) {
    effectiveStatus = "UNKNOWN";
  } else if (isStale) {
    effectiveStatus = "STALE";
  } else {
    effectiveStatus = params.status;
  }

  const isFresh =
    effectiveStatus === "AVAILABLE" ||
    effectiveStatus === "LIMITED" ||
    effectiveStatus === "UNAVAILABLE";

  // Never display a quantity (or 0) when unknown, stale, or unavailable.
  const quantity =
    effectiveStatus === "AVAILABLE" || effectiveStatus === "LIMITED"
      ? params.quantity
      : null;

  const { ageDays, freshnessLabel } = formatAvailabilityFreshness(
    effectiveStatus,
    params.updatedAt,
    now,
  );

  return {
    status: params.status,
    effectiveStatus,
    quantity,
    reportedQuantity: params.quantity,
    updatedAt: params.updatedAt,
    source: params.source,
    isStale,
    isFresh,
    ageDays,
    statusLabel: OFFER_AVAILABILITY_STATUS_LABELS[effectiveStatus],
    freshnessLabel,
    sourceLabel: OFFER_AVAILABILITY_SOURCE_LABELS[params.source],
  };
}

/**
 * Normalizes quantity relative to status before persisting.
 * UNKNOWN and UNAVAILABLE never store a misleading quantity.
 */
export function normalizeAvailabilityQuantity(
  status: OfferAvailabilityStatus,
  quantity: number | null | undefined,
): number | null {
  if (status === "UNKNOWN" || status === "UNAVAILABLE") {
    return null;
  }
  return quantity ?? null;
}
