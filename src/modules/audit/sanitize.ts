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
  /^Bearer\s+\S+$/i,
  /^Basic\s+(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/i,
  /^scrypt-[A-Za-z0-9+/=_-]+$/,
  /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/,
  /^data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=\s]+$/i,
  /^[a-f0-9]{64}$/i,
  /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/,
];

const INLINE_REDACTION_PATTERNS: readonly RegExp[] = [
  /\b[Bb][Ee][Aa][Rr][Ee][Rr]\s+(?![A-Za-zÀ-ÿ][a-zà-ÿ]+(?:\s|$|[;,.)\]"']))[A-Za-z0-9._~+/=-]+/g,
  /\b[Bb][Aa][Ss][Ii][Cc]\s+(?![A-Za-zÀ-ÿ][a-zà-ÿ]+(?:\s|$|[;,.)\]"']))(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?(?![A-Za-z0-9+/=])/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /scrypt-[A-Za-z0-9+/=_-]+/g,
  /data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+(?:\r?\n(?![A-Za-z][a-z]+(?:\s|$))[A-Za-z0-9+/=]+)*/gi,
  /\b[a-z0-9_-]*(?:password|passwd|senha|secret|segredo|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)[a-z0-9_-]*\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|\S+)/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g,
  /(?:\+\d{1,3}[\s.-]?)?\(\d{2}\)\s?\d{4,5}[\s.-]?\d{4}\b/g,
  /\+\d{1,3}[\s.-]?\d{2}[\s.-]?\d{4,5}[\s.-]?\d{4}\b/g,
  /(?<![A-Za-z0-9-])\d{14}(?![A-Za-z0-9-])/g,
  /(?<![A-Za-z0-9-])\+?55\d{10,11}(?![A-Za-z0-9-])/g,
  /(?<![A-Za-z0-9-])\d{10,11}(?![A-Za-z0-9-])/g,
  /\b[a-f0-9]{64}\b/gi,
  /\b[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\b/g,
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
  let redacted = trimmed;
  for (const pattern of INLINE_REDACTION_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  const codePoints = Array.from(redacted);
  if (codePoints.length > MAX_STRING_LENGTH) {
    return `${codePoints.slice(0, MAX_STRING_LENGTH).join("")}…`;
  }
  return redacted;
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
