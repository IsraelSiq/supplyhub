export const DOCUMENT_TYPES = [
  "CRMV",
  "CRF",
  "ANVISA_AFE",
  "MAPA",
  "ALVARA",
  "OTHER",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  CRMV: "Registro no CRMV",
  CRF: "Registro no CRF",
  ANVISA_AFE: "AFE da ANVISA",
  MAPA: "Registro no MAPA",
  ALVARA: "Alvará sanitário",
  OTHER: "Outro documento",
};

type Restrictable = {
  restrictionLevel?: "NONE" | "RESTRICTED";
  restricted?: boolean;
  requiredBuyerDocTypes: readonly DocumentType[];
};

export type RestrictionInfo = {
  restricted: boolean;
  requiredDocs: DocumentType[];
};

/**
 * Venda restrita: a product is restricted when its category is RESTRICTED or the
 * product itself is flagged; required docs are the union of both levels.
 * Phase 1 only shows the badge; enforcing docs before closing is Phase 2.
 */
export function resolveRestriction(
  category: Restrictable,
  product: Restrictable,
): RestrictionInfo {
  const restricted =
    category.restrictionLevel === "RESTRICTED" || product.restricted === true;
  const requiredDocs = restricted
    ? Array.from(
        new Set([
          ...category.requiredBuyerDocTypes,
          ...product.requiredBuyerDocTypes,
        ]),
      )
    : [];
  return { restricted, requiredDocs };
}

export function missingDocuments(
  info: RestrictionInfo,
  buyerApprovedDocs: readonly DocumentType[],
): DocumentType[] {
  return info.requiredDocs.filter((doc) => !buyerApprovedDocs.includes(doc));
}
