export async function requestJson<T>(
  path: string,
  method = "GET",
  input?: unknown,
): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(input === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
  });
  const parsed = await response.json();
  if (!response.ok)
    throw new Error(parsed.error ?? "Não foi possível concluir a operação.");
  return parsed as T;
}

export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Não foi possível concluir a operação.";
}

export function money(cents: number, precision = 2) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: precision,
  }).format(cents / 100);
}

export function dateTime(date: Date | string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(date));
}

export const control =
  "w-full rounded-md border bg-background px-3 py-2 text-sm";
export const panel = "rounded-xl border bg-card p-5";
export const layout = "mx-auto max-w-6xl space-y-6 px-4 py-10";
