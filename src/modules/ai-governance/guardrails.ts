import { AuthError } from "@/modules/auth-orgs/errors";

export type ProtectedFactCategory =
  "PRICE" | "STOCK" | "FISCAL_CODE" | "CONFIRMED_SPEC";

const PROTECTED_FACT_PATTERNS: Record<
  ProtectedFactCategory,
  readonly string[]
> = {
  PRICE: [
    "price",
    "preco",
    "unitprice",
    "unitpricecents",
    "pricecents",
    "pricetiers",
    "subtotal",
    "subtotalcents",
    "totalcents",
    "freightcents",
    "frete",
    "discount",
    "desconto",
    "valorunitario",
    "valortotal",
  ],
  STOCK: [
    "stock",
    "estoque",
    "inventory",
    "availablequantity",
    "stockquantity",
    "availability",
    "disponibilidade",
    "saldoestoque",
  ],
  FISCAL_CODE: [
    "ncm",
    "cest",
    "cfop",
    "cst",
    "csosn",
    "ean",
    "gtin",
    "gtinean",
    "eangtin",
    "anvisa",
    "registroanvisa",
    "registromapa",
    "fiscalcode",
    "codigofiscal",
    "icms",
    "ipi",
    "pis",
    "cofins",
    "tributacao",
  ],
  CONFIRMED_SPEC: [
    "attributeschema",
    "attributes",
    "technicalspecs",
    "especificacoes",
    "especificacaotecnica",
    "packquantity",
    "packunit",
    "baseunit",
    "unidadebase",
    "confirmedspec",
    "isconfirmedfact",
  ],
};

export type ProtectedFactViolation = {
  category: ProtectedFactCategory;
  fieldPath: string;
};

function normalizeKey(key: string): string {
  return key
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const INLINE_PROTECTED_VALUE_PATTERNS: readonly {
  category: ProtectedFactCategory;
  pattern: RegExp;
}[] = [
  {
    category: "PRICE",
    pattern: /(?:R\$\s*\d|\bBRL\s*\d|\bpre[çc]o\s*[:=]?\s*(?:R\$\s*)?\d)/i,
  },
  {
    category: "FISCAL_CODE",
    pattern:
      /\b(?:NCM|CEST|CFOP|GTIN|EAN|ANVISA|REGISTRO\s+ANVISA)\s*[:=#-]?\s*\d[\d.\-/]{3,}/i,
  },
  {
    category: "STOCK",
    pattern:
      /(?:\b(?:estoque|saldo(?:\s+de\s+estoque)?)\s*[:=]?\s*\d+|\bem\s+estoque\b|\bpront[ao]\s+(?:entrega|envio)\b|\b(?:quantidade|qtde?)(?:\s+(?:dispon[ií]ve(?:l|is)|em\s+estoque))?\s*[:=]\s*\d+|\b(?:quantidade|qtde?)\s+(?:dispon[ií]ve(?:l|is)|em\s+estoque)\s*[:=]?\s*\d+|\bdispon[ií]ve(?:l|is)\s*[:=]?\s*\d+(?!\d)(?!\s*(?:h\b|hs\b|horas?\b|dias?\b|semanas?\b|mes(?:es)?\b|anos?\b|minutos?\b|min\b|segundos?\b|[xX×/]\s*\d+\b))|\b\d+(?!\d)(?!\s*(?:h\b|hs\b|horas?\b|dias?\b|semanas?\b|mes(?:es)?\b|anos?\b|minutos?\b|min\b|segundos?\b|[xX×/]\s*\d+\b|tamanhos?\b|cores?\b|modelos?\b|vers(?:[õo]es|[ãa]o)\b|op[çc](?:[õo]es|[ãa]o)\b|formatos?\b|tipos?\b|sabores?\b|volumes?\b|calibres?\b|medidas?\b|varia[çc](?:[õo]es|[ãa]o)\b|estilos?\b|acabamentos?\b))\s+(?:[A-Za-zÀ-ÿ0-9.]{1,20}\s+)?dispon[ií]ve(?:l|is)\b)/i,
  },
];

function keySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function matchProtectedCategory(key: string): ProtectedFactCategory | null {
  const normalized = normalizeKey(key);
  const segments = keySegments(key);
  for (const [category, tokens] of Object.entries(PROTECTED_FACT_PATTERNS) as [
    ProtectedFactCategory,
    readonly string[],
  ][]) {
    if (
      tokens.some(
        (token) =>
          normalized === token ||
          segments.includes(token) ||
          (token.length >= 5 && normalized.includes(token)),
      )
    ) {
      return category;
    }
  }
  return null;
}

function walkPayload(
  value: unknown,
  pathPrefix: string,
  violations: ProtectedFactViolation[],
  depth = 0,
): void {
  if (depth > 6 || value === null || value === undefined) return;
  if (typeof value === "string") {
    for (const { category, pattern } of INLINE_PROTECTED_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        violations.push({
          category,
          fieldPath: pathPrefix || "(value)",
        });
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkPayload(value[i], `${pathPrefix}[${i}]`, violations, depth + 1);
    }
    return;
  }
  if (typeof value === "object") {
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const fieldPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      const category = matchProtectedCategory(key);
      if (category) {
        violations.push({ category, fieldPath });
      }
      walkPayload(entry, fieldPath, violations, depth + 1);
    }
  }
}

export function detectProtectedFactViolations(
  payload: Record<string, unknown>,
): ProtectedFactViolation[] {
  const violations: ProtectedFactViolation[] = [];
  walkPayload(payload, "", violations);
  return violations;
}

export function assertNoInventedFacts(payload: Record<string, unknown>): void {
  const violations = detectProtectedFactViolations(payload);
  if (violations.length === 0) return;
  const categories = [...new Set(violations.map((v) => v.category))].join(", ");
  const fields = violations
    .slice(0, 5)
    .map((v) => v.fieldPath)
    .join(", ");
  throw new AuthError(
    422,
    `Sugestões de IA não podem inventar ou inferir fatos comerciais/fiscais protegidos (${categories}: ${fields}).`,
    "AI_PROTECTED_FACT_FORBIDDEN",
  );
}
