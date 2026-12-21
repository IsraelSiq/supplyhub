import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";

export class CatalogError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "CatalogError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function getPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof err.code === "string") return err.code;
  if (err.cause && typeof err.cause.code === "string") return err.cause.code;
  return undefined;
}

export function toCatalogErrorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    return NextResponse.json(
      {
        error: {
          code:
            error.code ??
            (error.status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN"),
          message: error.message,
        },
      },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (error instanceof CatalogError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      { status: error.status },
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos na requisição.",
          details: error.issues.map((issue) => {
            const nestedMessage =
              issue.code === "invalid_key" && "issues" in issue
                ? issue.issues[0]?.message
                : undefined;
            const key = issue.path.at(-1);
            return {
              path: issue.path.join("."),
              message:
                nestedMessage && typeof key === "string"
                  ? `Chave "${key}" inválida: ${nestedMessage}.`
                  : issue.message,
            };
          }),
        },
      },
      { status: 400 },
    );
  }

  const pgCode = getPgErrorCode(error);
  if (pgCode === "23505") {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: "Já existe um registro com esses dados únicos.",
        },
      },
      { status: 409 },
    );
  }
  if (pgCode === "23503") {
    return NextResponse.json(
      {
        error: {
          code: "REFERENCE_CONFLICT",
          message:
            "Registro referenciado não encontrado ou ainda está em uso por outros itens.",
        },
      },
      { status: 409 },
    );
  }
  if (pgCode === "22P02") {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_IDENTIFIER",
          message: "Identificador inválido.",
        },
      },
      { status: 400 },
    );
  }

  console.error("[catalog-api]", error);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar a solicitação.",
      },
    },
    { status: 500 },
  );
}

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
