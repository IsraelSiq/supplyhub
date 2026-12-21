const MAX_DEPTH = 3;
const MAX_KEYS = 20;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 256;

const SENSITIVE_KEY_FRAGMENTS = [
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
  "cpf",
  "cnpj",
];

const SECRET_VALUE_PATTERNS = [
  /^Bearer\s+\S+/i,
  /^Basic\s+\S+/i,
  /^scrypt-[A-Za-z0-9+/=_-]+/,
  /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/,
  /^data:[a-z0-9/+.-]+;base64,/i,
  /\b[a-f0-9]{64}\b/i,
  /\b[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\b/,
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment),
  );
}

function sanitizeString(value: string): string {
  const trimmed = value.trim();
  if (SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return "[REDACTED]";
  }
  const codePoints = Array.from(trimmed);
  if (codePoints.length > MAX_STRING_LENGTH) {
    return `${codePoints.slice(0, MAX_STRING_LENGTH).join("")}…`;
  }
  return trimmed;
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    return sanitizeString(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    let count = 0;
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (count >= MAX_KEYS) break;
      if (isSensitiveKey(key)) continue;
      const sanitized = sanitizeValue(entry, depth + 1);
      if (sanitized !== undefined) {
        output[key] = sanitized;
        count++;
      }
    }
    return output;
  }
  return undefined;
}

export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!metadata) return {};
  const result = sanitizeValue(metadata, 0);
  return result && typeof result === "object" && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : {};
}
