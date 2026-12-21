import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";

export const CORRELATION_ID_HEADER = "x-correlation-id";
export const REQUEST_ID_HEADER = "x-request-id";

const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{8,64}$/;
const correlationStorage = new AsyncLocalStorage<string>();

export function getCurrentCorrelationId(): string | undefined {
  return correlationStorage.getStore();
}

export function runWithCorrelationId<T>(
  correlationId: string,
  fn: () => T,
): T {
  return correlationStorage.run(correlationId, fn);
}

export function normalizeCorrelationId(
  value: string | null | undefined,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !CORRELATION_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function resolveCorrelationId(
  source?: Request | Headers | string | null,
): string {
  if (typeof source === "string") {
    return normalizeCorrelationId(source) ?? randomUUID();
  }
  const headers =
    source && "headers" in source ? source.headers : (source ?? null);
  if (headers) {
    const fromCorrelation = normalizeCorrelationId(
      headers.get(CORRELATION_ID_HEADER),
    );
    if (fromCorrelation) return fromCorrelation;
    const fromRequestId = normalizeCorrelationId(
      headers.get(REQUEST_ID_HEADER),
    );
    if (fromRequestId) return fromRequestId;
  }
  return randomUUID();
}

export function withCorrelationHeader<T extends NextResponse>(
  response: T,
  correlationId: string,
): T {
  response.headers.set(CORRELATION_ID_HEADER, correlationId);
  return response;
}
