import { sql, type SQL } from "drizzle-orm";

export const BRAZILIAN_STATES = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
] as const;

export type BrazilianState = (typeof BRAZILIAN_STATES)[number];

const STATE_SET = new Set<string>(BRAZILIAN_STATES);

// Official Correios CEP ranges by UF (first 5 digits, inclusive).
const CEP_PREFIX_RANGES: ReadonlyArray<
  readonly [number, number, BrazilianState]
> = [
  [1000, 19999, "SP"],
  [20000, 28999, "RJ"],
  [29000, 29999, "ES"],
  [30000, 39999, "MG"],
  [40000, 48999, "BA"],
  [49000, 49999, "SE"],
  [50000, 56999, "PE"],
  [57000, 57999, "AL"],
  [58000, 58999, "PB"],
  [59000, 59999, "RN"],
  [60000, 63999, "CE"],
  [64000, 64999, "PI"],
  [65000, 65999, "MA"],
  [66000, 68899, "PA"],
  [68900, 68999, "AP"],
  [69000, 69299, "AM"],
  [69300, 69399, "RR"],
  [69400, 69899, "AM"],
  [69900, 69999, "AC"],
  [70000, 72799, "DF"],
  [72800, 72999, "GO"],
  [73000, 73699, "DF"],
  [73700, 76799, "GO"],
  [76800, 76999, "RO"],
  [77000, 77999, "TO"],
  [78000, 78899, "MT"],
  [79000, 79999, "MS"],
  [80000, 87999, "PR"],
  [88000, 89999, "SC"],
  [90000, 99999, "RS"],
];

export function normalizeState(value?: string | null): BrazilianState | null {
  if (!value) return null;
  const cleaned = value.trim().toUpperCase();
  return STATE_SET.has(cleaned) ? (cleaned as BrazilianState) : null;
}

export function normalizeCep(value?: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

export function stateFromCep(cep?: string | null): BrazilianState | null {
  const normalized = normalizeCep(cep);
  if (!normalized) return null;
  const prefix = Number(normalized.slice(0, 5));
  const found = CEP_PREFIX_RANGES.find(
    ([start, end]) => prefix >= start && prefix <= end,
  );
  return found ? found[2] : null;
}

export type CoverageAreaRecord = {
  type: "BRASIL" | "STATE" | "CITY" | "CEP_RANGE";
  state: string | null;
  city: string | null;
  cepStart: string | null;
  cepEnd: string | null;
};

export type BuyerLocation = {
  state?: string | null;
  city?: string | null;
  cep?: string | null;
};

export type ResolvedBuyerLocation = {
  state: BrazilianState | null;
  city: string | null;
  cep: string | null;
  conflictingState?: BrazilianState | null;
};

export function resolveBuyerLocation(
  location?: BuyerLocation,
): ResolvedBuyerLocation {
  const cep = normalizeCep(location?.cep);
  const explicitState = normalizeState(location?.state);
  const cepState = cep ? stateFromCep(cep) : null;
  const conflictingState =
    cepState && explicitState && explicitState !== cepState
      ? explicitState
      : null;
  const state = cepState ?? explicitState;
  const city = conflictingState ? null : location?.city?.trim() || null;
  return conflictingState
    ? { state, city, cep, conflictingState }
    : { state, city, cep };
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function matchesCoverageArea(
  area: CoverageAreaRecord,
  location: ResolvedBuyerLocation,
): boolean {
  if (!location.state && !location.cep && !location.city) {
    return true;
  }

  switch (area.type) {
    case "BRASIL":
      return true;
    case "STATE":
      return (
        location.state !== null &&
        area.state !== null &&
        area.state.trim().toUpperCase() === location.state
      );
    case "CITY": {
      if (!location.state || !area.state) return false;
      if (area.state.trim().toUpperCase() !== location.state) return false;
      if (location.conflictingState) return false;
      if (!location.city || !area.city) return true;
      return normalizeText(area.city) === normalizeText(location.city);
    }
    case "CEP_RANGE": {
      if (!location.cep || !area.cepStart || !area.cepEnd) return false;
      const start = area.cepStart.trim();
      const end = area.cepEnd.trim();
      return location.cep >= start && location.cep <= end;
    }
  }
}

export function isSupplierEligibleForLocation(
  areas: readonly CoverageAreaRecord[],
  location: BuyerLocation | ResolvedBuyerLocation,
): boolean {
  const resolved =
    "conflictingState" in location && location.conflictingState
      ? (location as ResolvedBuyerLocation)
      : resolveBuyerLocation(location);
  if (!resolved.state && !resolved.cep && !resolved.city) {
    return true;
  }
  return areas.some((area) => matchesCoverageArea(area, resolved));
}

export function buildCoverageAreaMatchSql(
  location: ResolvedBuyerLocation,
): SQL | null {
  if (!location.state && !location.cep && !location.city) {
    return null;
  }

  const branches: SQL[] = [sql`sca.type = 'BRASIL'`];

  if (location.state) {
    branches.push(
      sql`(sca.type = 'STATE' AND upper(trim(sca.state)) = ${location.state})`,
    );
    if (location.city) {
      branches.push(
        sql`(sca.type = 'CITY' AND upper(trim(sca.state)) = ${location.state} AND immutable_unaccent(lower(coalesce(sca.city, ''))) = immutable_unaccent(lower(${location.city})))`,
      );
    } else if (!location.conflictingState) {
      branches.push(
        sql`(sca.type = 'CITY' AND upper(trim(sca.state)) = ${location.state})`,
      );
    }
  }

  if (location.cep) {
    branches.push(
      sql`(sca.type = 'CEP_RANGE' AND trim(sca.cep_start) <= ${location.cep} AND trim(sca.cep_end) >= ${location.cep})`,
    );
  }

  return sql`(${sql.join(branches, sql` OR `)})`;
}
