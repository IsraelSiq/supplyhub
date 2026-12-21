import { parsePriceReaisToCents } from "@/modules/catalog";

export type RawSearchParams = Record<string, string | string[] | undefined>;

export type ParsedSearchFilters = {
  q: string;
  segmento: string;
  categoria: string;
  ean: string;
  uf: string;
  cidade: string;
  cep: string;
  restricted: "all" | "restricted" | "unrestricted";
  precoMin: string;
  precoMax: string;
  minPriceCents: number | undefined;
  maxPriceCents: number | undefined;
  includeOnQuote: boolean;
  page: number;
  attributes: Record<string, string>;
};

export function firstSearchParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function parsePageParam(raw: string): number {
  if (!raw) return 1;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return parsed;
}

function parseBoolFlag(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "on";
}

export function parseBuscarSearchParams(
  params: RawSearchParams,
): ParsedSearchFilters {
  const q = firstSearchParam(params.q).trim();
  const segmento = firstSearchParam(params.segmento || params.segment).trim();
  const categoria = firstSearchParam(
    params.categoria || params.category,
  ).trim();
  const ean = firstSearchParam(params.ean).trim();
  const uf = firstSearchParam(params.uf || params.state)
    .trim()
    .toUpperCase();
  const cidade = firstSearchParam(params.cidade || params.city).trim();
  const cep = firstSearchParam(params.cep).trim();
  const restricaoRaw = firstSearchParam(
    params.restricao || params.restricted,
  ).trim();
  const restricted =
    restricaoRaw === "restricted" || restricaoRaw === "unrestricted"
      ? restricaoRaw
      : "all";

  const precoMin = firstSearchParam(params.precoMin).trim();
  const precoMax = firstSearchParam(params.precoMax).trim();
  const minPriceCents = precoMin ? parsePriceReaisToCents(precoMin) : undefined;
  const maxPriceCents = precoMax ? parsePriceReaisToCents(precoMax) : undefined;
  const includeOnQuote = parseBoolFlag(
    firstSearchParam(params.incluirSobCotacao || params.includeOnQuote),
  );
  const page = parsePageParam(
    firstSearchParam(params.pagina || params.page).trim(),
  );

  const attributes: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key.startsWith("attr.")) {
      const attrKey = key.slice(5);
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(attrKey)) continue;
      const v = firstSearchParam(value).trim();
      if (v) attributes[attrKey] = v;
    }
  }

  return {
    q,
    segmento,
    categoria,
    ean,
    uf,
    cidade,
    cep,
    restricted,
    precoMin,
    precoMax,
    minPriceCents,
    maxPriceCents,
    includeOnQuote,
    page,
    attributes,
  };
}

export function buildSearchQueryParams(
  filters: ParsedSearchFilters,
  overrides?: Partial<{
    segmento: string;
    categoria: string;
    page: number;
    attributes: Record<string, string>;
  }>,
): URLSearchParams {
  const sp = new URLSearchParams();
  const segmento =
    overrides && "segmento" in overrides
      ? (overrides.segmento ?? "")
      : filters.segmento;
  const categoria =
    overrides && "categoria" in overrides
      ? (overrides.categoria ?? "")
      : filters.categoria;
  const page =
    overrides && "page" in overrides ? (overrides.page ?? 1) : filters.page;
  const attributes =
    overrides && "attributes" in overrides
      ? (overrides.attributes ?? {})
      : filters.attributes;

  if (filters.q) sp.set("q", filters.q);
  if (segmento) sp.set("segmento", segmento);
  if (categoria) sp.set("categoria", categoria);
  if (filters.ean) sp.set("ean", filters.ean);
  if (filters.uf) sp.set("uf", filters.uf);
  if (filters.cidade) sp.set("cidade", filters.cidade);
  if (filters.cep) sp.set("cep", filters.cep);
  if (filters.restricted !== "all") sp.set("restricao", filters.restricted);
  if (filters.precoMin) sp.set("precoMin", filters.precoMin);
  if (filters.precoMax) sp.set("precoMax", filters.precoMax);
  if (filters.includeOnQuote) sp.set("incluirSobCotacao", "1");
  if (page > 1) sp.set("pagina", String(page));

  for (const key of Object.keys(attributes).sort()) {
    const val = attributes[key]?.trim();
    if (val) sp.set(`attr.${key}`, val);
  }

  return sp;
}

export function buildBuscarHref(
  filters: ParsedSearchFilters,
  overrides?: Parameters<typeof buildSearchQueryParams>[1],
): string {
  const qs = buildSearchQueryParams(filters, overrides).toString();
  return qs ? `/buscar?${qs}` : "/buscar";
}

export function buildProductDetailHref(
  productId: string,
  filters: ParsedSearchFilters,
): string {
  const qs = buildSearchQueryParams(filters).toString();
  return qs ? `/produtos/${productId}?${qs}` : `/produtos/${productId}`;
}
