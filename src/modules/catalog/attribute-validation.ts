import type {
  AttributeSchema,
  AttributeSchemaIssue,
} from "@/db/schema/catalog";

export type ProductAttributes = Record<string, string | number | boolean>;

function isMissingAttributeValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  return false;
}

/**
 * Validates product attributes against a category's attribute_schema,
 * enforcing required fields, value types, and select options without imposing
 * fixed global attributes. Extra attributes outside the schema are allowed.
 */
export function validateProductAttributesDetailed(
  attributes: ProductAttributes,
  schema: AttributeSchema,
): AttributeSchemaIssue[] {
  const issues: AttributeSchemaIssue[] = [];

  for (const [key, def] of Object.entries(schema)) {
    const value = attributes[key];
    if (isMissingAttributeValue(value)) {
      if (def.required) {
        issues.push({
          field: key,
          label: def.label,
          code: "REQUIRED",
          message: `Atributo obrigatório "${def.label}" não informado.`,
        });
      }
      continue;
    }

    switch (def.type) {
      case "text":
        if (typeof value !== "string") {
          issues.push({
            field: key,
            label: def.label,
            code: "INVALID_TYPE",
            message: `Atributo "${def.label}" deve ser texto.`,
          });
        }
        break;
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          issues.push({
            field: key,
            label: def.label,
            code: "INVALID_TYPE",
            message: `Atributo "${def.label}" deve ser numérico.`,
          });
        }
        break;
      case "boolean":
        if (typeof value !== "boolean") {
          issues.push({
            field: key,
            label: def.label,
            code: "INVALID_TYPE",
            message: `Atributo "${def.label}" deve ser verdadeiro ou falso.`,
          });
        }
        break;
      case "select":
        if (
          typeof value !== "string" ||
          (def.options &&
            def.options.length > 0 &&
            !def.options.includes(value))
        ) {
          issues.push({
            field: key,
            label: def.label,
            code: "INVALID_OPTION",
            message: `Atributo "${def.label}" deve ser uma das opções: ${(def.options ?? []).join(", ")}.`,
          });
        }
        break;
    }
  }

  return issues;
}

export function validateProductAttributes(
  attributes: ProductAttributes,
  schema: AttributeSchema,
): string[] {
  return validateProductAttributesDetailed(attributes, schema).map(
    (issue) => issue.message,
  );
}

function parseLocaleAttributeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized =
    trimmed.includes(",") && trimmed.includes(".")
      ? trimmed.replace(/\./g, "").replace(",", ".")
      : trimmed.includes(",")
        ? trimmed.replace(",", ".")
        : trimmed;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseStrictAttributeBoolean(raw: string): boolean | null {
  const lower = raw.trim().toLowerCase();
  if (["true", "1", "sim", "s", "yes", "y"].includes(lower)) return true;
  if (["false", "0", "nao", "não", "n", "no"].includes(lower)) return false;
  return null;
}

/**
 * Coerces string attribute values (e.g. from CSV columns `attr_<key>` or JSON)
 * according to a category's attribute_schema and validates them.
 */
export function coerceAndValidateCsvAttributes(
  rawAttributes: Record<string, string | number | boolean>,
  schema: AttributeSchema,
): {
  attributes: ProductAttributes;
  issues: AttributeSchemaIssue[];
} {
  const coerced: ProductAttributes = {};
  const parseIssues: AttributeSchemaIssue[] = [];
  const failedKeys = new Set<string>();

  for (const [key, rawValue] of Object.entries(rawAttributes)) {
    if (isMissingAttributeValue(rawValue)) continue;
    const def = schema[key];
    if (!def) {
      coerced[key] = typeof rawValue === "string" ? rawValue.trim() : rawValue;
      continue;
    }

    switch (def.type) {
      case "text":
      case "select":
        coerced[key] =
          typeof rawValue === "string" ? rawValue.trim() : rawValue;
        break;
      case "number":
        if (typeof rawValue === "number") {
          coerced[key] = rawValue;
        } else if (typeof rawValue === "string") {
          const parsed = parseLocaleAttributeNumber(rawValue);
          if (parsed === null) {
            failedKeys.add(key);
            parseIssues.push({
              field: key,
              label: def.label,
              code: "INVALID_TYPE",
              message: `Atributo "${def.label}" deve ser numérico.`,
            });
          } else {
            coerced[key] = parsed;
          }
        } else {
          coerced[key] = rawValue;
        }
        break;
      case "boolean":
        if (typeof rawValue === "boolean") {
          coerced[key] = rawValue;
        } else if (typeof rawValue === "string") {
          const parsed = parseStrictAttributeBoolean(rawValue);
          if (parsed === null) {
            failedKeys.add(key);
            parseIssues.push({
              field: key,
              label: def.label,
              code: "INVALID_TYPE",
              message: `Atributo "${def.label}" deve ser verdadeiro ou falso.`,
            });
          } else {
            coerced[key] = parsed;
          }
        } else {
          coerced[key] = rawValue;
        }
        break;
    }
  }

  const schemaIssues = validateProductAttributesDetailed(
    coerced,
    schema,
  ).filter((issue) => !failedKeys.has(issue.field));

  return {
    attributes: coerced,
    issues: [...parseIssues, ...schemaIssues],
  };
}
