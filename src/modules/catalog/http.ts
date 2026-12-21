import type { NextResponse } from "next/server";
import {
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import { toCatalogErrorResponse } from "./errors";

export async function respondCatalog(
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
    return withCorrelationHeader(toCatalogErrorResponse(error), correlationId);
  }
}
