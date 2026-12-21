const DEFAULT_AUTH_REDIRECT = "/empresa";

export function sanitizeReturnPath(
  raw: string | string[] | undefined | null,
  fallback = DEFAULT_AUTH_REDIRECT,
): string {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  if (!value) return fallback;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return fallback;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return fallback;
  }
  try {
    const parsed = new URL(value, "http://supplyhub.local");
    if (parsed.origin !== "http://supplyhub.local") return fallback;
    if (parsed.pathname === "/login" || parsed.pathname === "/cadastro") {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function buildAuthHref(
  route: "/login" | "/cadastro",
  nextPath?: string | null,
): string {
  const safe = sanitizeReturnPath(nextPath, "");
  if (!safe) return route;
  const params = new URLSearchParams({ next: safe });
  return `${route}?${params.toString()}`;
}
