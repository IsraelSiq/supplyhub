import { NextResponse } from "next/server";
import {
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import { toCatalogErrorResponse } from "@/modules/catalog/errors";
import { StorageError } from "@/modules/storage/service";
import { IngestionError } from "./pipeline";
import { XlsxError } from "./xlsx";

export function toIngestionErrorResponse(error: unknown): NextResponse {
  if (error instanceof IngestionError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  if (error instanceof XlsxError) {
    return NextResponse.json(
      { error: error.message, code: error.code, ...error.sheetSelection },
      { status: error.status },
    );
  }
  if (error instanceof StorageError) {
    return NextResponse.json(
      { error: error.message, code: "STORAGE_ERROR" },
      { status: error.status },
    );
  }
  return toCatalogErrorResponse(error);
}

export async function respondIngestion(
  run: (correlationId: string) => Promise<NextResponse>,
  request?: Request,
): Promise<NextResponse> {
  const correlationId = resolveCorrelationId(request);
  try {
    const response = await runWithCorrelationId(correlationId, () =>
      run(correlationId),
    );
    return withCorrelationHeader(response, correlationId);
  } catch (error) {
    return withCorrelationHeader(
      toIngestionErrorResponse(error),
      correlationId,
    );
  }
}

export function parseColumnMapField(
  raw: unknown,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const result: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "string") result[k] = v;
        }
        return result;
      }
    } catch {
      throw new IngestionError(
        "INVALID_COLUMN_MAP",
        "Mapeamento de colunas JSON inválido.",
        400,
      );
    }
    throw new IngestionError(
      "INVALID_COLUMN_MAP",
      "Mapeamento de colunas deve ser um objeto JSON.",
      400,
    );
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") result[k] = v;
    }
    return result;
  }
  return undefined;
}
