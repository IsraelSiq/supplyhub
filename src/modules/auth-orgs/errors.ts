export const SUSPENDED_ORGANIZATION_MESSAGE =
  "Sua empresa está suspensa. O acesso às ações da plataforma foi bloqueado até a reativação pela administração.";

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === "23505") return true;
  return error.cause !== error && isUniqueViolation(error.cause);
}
