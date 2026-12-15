import {
  allSeedProducts,
  seedOrganizations,
  seedSegments,
} from "@/db/seed-data";
import { resolveRestriction } from "@/modules/compliance/restriction";

// Phase 1 shell preview built from the seed data. Real search (PR 5) reads Postgres.
export type PreviewProduct = {
  key: string;
  name: string;
  brand?: string;
  segmentName: string;
  categoryName: string;
  baseUnit: string;
  restricted: boolean;
  requiredDocs: string[];
  supplierNames: string[];
};

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function previewProducts(): PreviewProduct[] {
  return allSeedProducts().map(({ segment, category, product }) => {
    const restriction = resolveRestriction(category, {
      restricted: product.restricted,
      requiredBuyerDocTypes: product.requiredBuyerDocTypes ?? [],
    });
    return {
      key: product.key,
      name: product.name,
      brand: product.brand,
      segmentName: segment.name,
      categoryName: category.name,
      baseUnit: product.baseUnit,
      restricted: restriction.restricted,
      requiredDocs: restriction.requiredDocs,
      supplierNames: seedOrganizations
        .filter((org) =>
          org.offers?.some((offer) => offer.productKey === product.key),
        )
        .map((org) => org.tradeName),
    };
  });
}

export function searchPreviewProducts(
  query: string,
  segmentSlug?: string,
): PreviewProduct[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const segmentName = segmentSlug
    ? seedSegments.find((s) => s.slug === segmentSlug)?.name
    : undefined;
  const aliasesByKey = new Map(
    allSeedProducts().map(({ product }) => [
      product.key,
      product.aliases ?? [],
    ]),
  );
  return previewProducts().filter((product) => {
    if (segmentName && product.segmentName !== segmentName) return false;
    if (terms.length === 0) return true;
    const haystack = normalize(
      [
        product.name,
        product.brand,
        product.categoryName,
        ...(aliasesByKey.get(product.key) ?? []),
      ].join(" "),
    );
    return terms.every((term) => haystack.includes(term));
  });
}
