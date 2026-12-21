import { createHash } from "node:crypto";

const MAX_DEPTH = 3;
const MAX_KEYS = 30;
const MAX_ARRAY_ITEMS = 30;
const MAX_STRING_LENGTH = 1000;

const EXCLUDED_KEY_FRAGMENTS = [
  "password",
  "passwd",
  "senha",
  "token",
  "secret",
  "segredo",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "session",
  "credential",
  "privatekey",
  "private_key",
  "documentcontent",
  "document_content",
  "filecontent",
  "file_content",
  "rawdocument",
  "raw_document",
  "base64",
  "contentbytes",
  "content_bytes",
  "email",
  "phone",
  "telefone",
  "whatsapp",
  "address",
  "endereco",
  "cep",
  "cpf",
  "cnpj",
  "contactname",
  "contact_name",
  "fullname",
  "full_name",
  "thirdparty",
  "third_party",
  "othertenant",
  "other_tenant",
  "competitor",
  "otherorg",
  "other_org",
];

const INLINE_REDACTION_PATTERNS: readonly RegExp[] = [
  /\b[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]+/g,
  /\b[Bb][Aa][Ss][Ii][Cc]\s+(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g,
  /(?:\+\d{1,3}[\s.-]?)?\(\d{2}\)\s?\d{4,5}[\s.-]?\d{4}\b/g,
  /\+\d{1,3}[\s.-]?\d{2}[\s.-]?\d{4,5}[\s.-]?\d{4}\b/g,
  /\b[a-f0-9]{64}\b/gi,
];

function hasSensitiveInlineValue(value: string): boolean {
  return INLINE_REDACTION_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  });
}

function isExcludedKey(key: string): boolean {
  if (hasSensitiveInlineValue(key)) return true;
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
  return EXCLUDED_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment),
  );
}

function sanitizeKeyLabel(key: string): string {
  return hasSensitiveInlineValue(key) ? "[REDACTED_KEY]" : redactString(key);
}

function redactString(value: string): string {
  let redacted = value.trim();
  for (const pattern of INLINE_REDACTION_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  const chars = Array.from(redacted);
  if (chars.length > MAX_STRING_LENGTH) {
    return `${chars.slice(0, MAX_STRING_LENGTH).join("")}…`;
  }
  return redacted;
}

function sanitizeValue(
  value: unknown,
  depth: number,
  pathPrefix: string,
  minimizedFields: Set<string>,
  strippedFields: Set<string>,
): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    return redactString(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) =>
        sanitizeValue(
          item,
          depth + 1,
          pathPrefix,
          minimizedFields,
          strippedFields,
        ),
      )
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const safeKey = sanitizeKeyLabel(key);
      const fieldPath = pathPrefix ? `${pathPrefix}.${safeKey}` : safeKey;
      if (isExcludedKey(key)) {
        strippedFields.add(fieldPath);
        continue;
      }
      if (count >= MAX_KEYS) {
        strippedFields.add(fieldPath);
        continue;
      }
      const sanitized = sanitizeValue(
        entry,
        depth + 1,
        fieldPath,
        minimizedFields,
        strippedFields,
      );
      if (sanitized !== undefined) {
        out[key] = sanitized;
        minimizedFields.add(fieldPath);
        count++;
      }
    }
    return out;
  }
  return undefined;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export type MinimizedPromptResult = {
  minimizedInput: Record<string, unknown>;
  inputHash: string;
  minimizedFields: string[];
  strippedFields: string[];
};

export function minimizePromptInput(
  rawInput: Record<string, unknown>,
): MinimizedPromptResult {
  const minimizedFields = new Set<string>();
  const strippedFields = new Set<string>();
  const sanitized = sanitizeValue(
    rawInput,
    0,
    "",
    minimizedFields,
    strippedFields,
  );
  const minimizedInput =
    sanitized && typeof sanitized === "object" && !Array.isArray(sanitized)
      ? (sanitized as Record<string, unknown>)
      : {};
  const inputHash = createHash("sha256")
    .update(canonicalJson(minimizedInput))
    .digest("hex");
  return {
    minimizedInput,
    inputHash,
    minimizedFields: [...minimizedFields].sort(),
    strippedFields: [...strippedFields].sort(),
  };
}
