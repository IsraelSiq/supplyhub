import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { parsePriceReaisToCents, searchCatalog } from "@/modules/catalog";
import { respondCatalog } from "@/modules/catalog/http";

export const dynamic = "force-dynamic";

function parseCentsParam(
  centsRaw: string | null,
  reaisRaw: string | null,
): number | undefined {
  if (centsRaw !== null && centsRaw.trim() !== "") {
    const parsed = Number(centsRaw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  if (reaisRaw !== null && reaisRaw.trim() !== "") {
    return parsePriceReaisToCents(reaisRaw);
  }
  return undefined;
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  return raw === "true" || raw === "1" || raw === "on";
}

export async function GET(request: Request) {
  return respondCatalog(async () => {
    const db = getDb();
    const { searchParams } = new URL(request.url);

    const attributes: Record<string, string> = {};
    for (const [key, value] of searchParams.entries()) {
      if (key.startsWith("attr.") && value.trim()) {
        attributes[key.slice(5)] = value.trim();
      }
    }

    const restrictedParam =
      searchParams.get("restricted") ?? searchParams.get("restricao");
    const restricted =
      restrictedParam === "restricted" || restrictedParam === "unrestricted"
        ? restrictedParam
        : "all";

    const onlyEligible = parseBoolParam(searchParams.get("onlyEligible"));
    const minPriceCents = parseCentsParam(
      searchParams.get("minPriceCents"),
      searchParams.get("precoMin"),
    );
    const maxPriceCents = parseCentsParam(
      searchParams.get("maxPriceCents"),
      searchParams.get("precoMax"),
    );
    const includeOnQuote = parseBoolParam(
      searchParams.get("includeOnQuote") ??
        searchParams.get("incluirSobCotacao"),
    );

    const limitParam = searchParams.get("limit");
    const offsetParam = searchParams.get("offset");

    const result = await searchCatalog(db, {
      q: searchParams.get("q") ?? undefined,
      segmentSlug:
        searchParams.get("segment") ??
        searchParams.get("segmento") ??
        undefined,
      categoryId: searchParams.get("categoryId") ?? undefined,
      categorySlug:
        searchParams.get("category") ??
        searchParams.get("categoria") ??
        undefined,
      ean: searchParams.get("ean") ?? undefined,
      state: searchParams.get("state") ?? searchParams.get("uf") ?? undefined,
      city: searchParams.get("city") ?? searchParams.get("cidade") ?? undefined,
      cep: searchParams.get("cep") ?? undefined,
      restricted,
      attributes,
      minPriceCents,
      maxPriceCents,
      includeOnQuote,
      onlyEligible,
      limit: limitParam ? Number(limitParam) : undefined,
      offset: offsetParam ? Number(offsetParam) : undefined,
    });

    return NextResponse.json(result);
  }, request);
}
