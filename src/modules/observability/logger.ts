import {
  getCurrentCorrelationId,
  normalizeCorrelationId,
  sanitizeAuditMetadata,
} from "@/modules/audit";

export type LogLevel = "info" | "warn" | "error";

export type StructuredLogEntry = {
  timestamp: string;
  level: LogLevel;
  component: string;
  event: string;
  correlationId: string;
  fields: Record<string, unknown>;
};

export type LogSink = (entry: StructuredLogEntry, serialized: string) => void;

export interface StructuredLogger {
  info(
    event: string,
    fields?: Record<string, unknown>,
    correlationId?: string | null,
  ): StructuredLogEntry;
  warn(
    event: string,
    fields?: Record<string, unknown>,
    correlationId?: string | null,
  ): StructuredLogEntry;
  error(
    event: string,
    fields?: Record<string, unknown>,
    correlationId?: string | null,
  ): StructuredLogEntry;
}

const defaultSink: LogSink = (entry, serialized) => {
  if (entry.level === "error") {
    console.error(serialized);
  } else if (entry.level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
};

const UNFORMATTED_PII_DIGIT_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9-])\d{14}(?![A-Za-z0-9-])/g,
  /(?<![A-Za-z0-9-])\+?55\d{10,11}(?![A-Za-z0-9-])/g,
  /(?<![A-Za-z0-9-])\d{10,11}(?![A-Za-z0-9-])/g,
];

export function sanitizeOperationalError(
  error: unknown,
  fallback = "Falha operacional ao processar o job.",
): string {
  const raw =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : "";
  if (!raw.trim()) return fallback;
  const sanitized = sanitizeAuditMetadata({ message: raw }).message;
  if (typeof sanitized !== "string" || !sanitized.trim()) {
    return fallback;
  }
  let redacted = sanitized;
  for (const pattern of UNFORMATTED_PII_DIGIT_PATTERNS) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted.trim() ? redacted : fallback;
}

export function createStructuredLogger(options: {
  component: string;
  sink?: LogSink;
  clock?: () => Date;
}): StructuredLogger {
  const sink = options.sink ?? defaultSink;
  const clock = options.clock ?? (() => new Date());

  function emit(
    level: LogLevel,
    event: string,
    fields?: Record<string, unknown>,
    correlationId?: string | null,
  ): StructuredLogEntry {
    const resolvedCorrelationId =
      normalizeCorrelationId(correlationId) ??
      (typeof fields?.correlationId === "string"
        ? normalizeCorrelationId(fields.correlationId)
        : null) ??
      getCurrentCorrelationId() ??
      "uncorrelated";
    const sanitizedFields = sanitizeAuditMetadata(fields);
    delete sanitizedFields.correlationId;

    const entry: StructuredLogEntry = {
      timestamp: clock().toISOString(),
      level,
      component: options.component,
      event,
      correlationId: resolvedCorrelationId,
      fields: sanitizedFields,
    };
    sink(entry, JSON.stringify(entry));
    return entry;
  }

  return {
    info: (event, fields, correlationId) =>
      emit("info", event, fields, correlationId),
    warn: (event, fields, correlationId) =>
      emit("warn", event, fields, correlationId),
    error: (event, fields, correlationId) =>
      emit("error", event, fields, correlationId),
  };
}
