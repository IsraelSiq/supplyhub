import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { searchCatalog, toCatalogErrorResponse } from "@/modules/catalog";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { searchParams } = new URL(request.url);

    const attributes: Record<string, string> = {};
    for (const [key, value] of searchParams.entries()) {
      if (key.startsWith("attr.") && value.trim()) {
        attributes[key.slice(5)] = value.trim();
      }
    }

    const restrictedParam = searchParams.get("restricted");
    const restricted =
      restrictedParam === "restricted" || restrictedParam === "unrestricted"
        ? restrictedParam
        : "all";

    const onlyEligibleParam = searchParams.get("onlyEligible");
    const onlyEligible =
      onlyEligibleParam === null
        ? undefined
        : onlyEligibleParam === "true" || onlyEligibleParam === "1";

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
      onlyEligible,
      limit: limitParam ? Number(limitParam) : undefined,
      offset: offsetParam ? Number(offsetParam) : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    return toCatalogErrorResponse(error);
  }
}
