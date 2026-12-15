import { isIP } from "node:net";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { AuthError } from "./errors";
import {
  getSession,
  sessionCookie,
  sessionCookieOptions,
  sessionSeconds,
} from "./session";

export async function sessionFromCookie() {
  return (await cookies()).get(sessionCookie)?.value;
}

export async function requireSession() {
  const identity = await getSession(await sessionFromCookie());
  if (!identity) throw new AuthError(401, "Faça login para continuar.");
  return identity;
}

export function authResponse(token: string, status = 200) {
  const response = json({ ok: true }, status);
  response.cookies.set(sessionCookie, token, {
    ...sessionCookieOptions,
    maxAge: token ? sessionSeconds : 0,
  });
  return response;
}

export function json(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const parsedOrigin = origin && URL.parse(origin);
  const fetchSite = request.headers.get("sec-fetch-site");
  const expected =
    process.env.AUTH_ORIGIN ??
    (fetchSite === "same-origin" ? origin : externalOrigin(request));
  if (
    parsedOrigin &&
    (parsedOrigin.protocol === "https:" || parsedOrigin.protocol === "http:") &&
    parsedOrigin.origin === origin &&
    (fetchSite === null || fetchSite === "same-origin") &&
    origin === expected
  ) {
    return;
  }
  throw new AuthError(403, "Origem da solicitação inválida.");
}

function externalOrigin(request: Request) {
  const url = new URL(request.url);
  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    url.host;
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const protocol =
    forwardedProto === "https" || forwardedProto === "http"
      ? `${forwardedProto}:`
      : url.protocol;
  if (!host || /[\s\\/@?#,]/.test(host)) return undefined;
  return URL.parse(`${protocol}//${host}`)?.origin;
}

export function getClientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",").at(-1)?.trim();
  return ip && isIP(ip) ? ip.toLowerCase() : "unknown";
}

export async function readInput<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<T> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    throw new AuthError(415, "Envie os dados no formato JSON.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new AuthError(400, "Dados inválidos.");
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 64 * 1024) {
      await reader.cancel();
      throw new AuthError(413, "Dados demais para uma única solicitação.");
    }
    body += decoder.decode(value, { stream: true });
  }
  let input: unknown;
  try {
    input = JSON.parse(body + decoder.decode());
  } catch {
    throw new AuthError(400, "Dados inválidos.");
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path.at(-1);
    const customMessage =
      issue.code === "custom" ||
      (issue.code === "invalid_format" &&
        ["cnpj", "cep", "cepStart", "cepEnd"].includes(String(field)));
    throw new AuthError(
      400,
      customMessage
        ? issue.message
        : `Verifique os dados informados${field ? ` (${String(field)})` : ""}.`,
    );
  }
  return parsed.data;
}

export async function respond(run: () => Promise<NextResponse>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AuthError)
      return json({ error: error.message }, error.status);
    console.error("Falha inesperada em auth-orgs.");
    return json({ error: "Não foi possível concluir a operação." }, 500);
  }
}
