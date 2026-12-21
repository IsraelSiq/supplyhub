import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { resolveCorrelationId, withCorrelationHeader } from "@/modules/audit";
import { sessionFromCookie } from "@/modules/auth-orgs/http";
import { getSession } from "@/modules/auth-orgs/session";
import { hashMagicToken } from "@/modules/notifications/magic-tokens";
import { magicIp } from "@/modules/rfq/http";
import { consumeBucket, findRateLimitedInvite } from "./rate-limit-store";

// Per-method fixed windows shared across instances. Path parameters never form
// part of the bucket: changing a resource ID must not reset a user's quota.
export const RATE_LIMIT_POLICIES = {
  "POST /api/ai/suggestions": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/ai/suggestions/[id]/apply": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/ai/suggestions/[id]/review": {
    limit: 30,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/auth/login": { limit: 30, windowSeconds: 900, scope: "ip" },
  "POST /api/auth/register": { limit: 12, windowSeconds: 900, scope: "ip" },
  "POST /api/magic": { limit: 10, windowSeconds: 60, scope: "token" },
  "POST /api/notifications/magic-links/verify": {
    limit: 20,
    windowSeconds: 60,
    scope: "token",
  },
  "GET /api/quotes/[inviteId]": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/quotes/[inviteId]": {
    limit: 15,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/requisitions": { limit: 20, windowSeconds: 60, scope: "session" },
  "PATCH /api/requisitions/[id]": {
    limit: 30,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/requisitions/[id]/submit": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/requisitions/[id]/decision": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/requisitions/[id]/convert": {
    limit: 15,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/requisitions/[id]/cancel": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/rfqs": { limit: 15, windowSeconds: 60, scope: "session" },
  "POST /api/rfqs/match": { limit: 30, windowSeconds: 60, scope: "session" },
  "POST /api/rfqs/[id]/checkout": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/rfqs/[id]/negotiation/[inviteId]": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/rfqs/[id]/negotiation/[inviteId]": {
    limit: 15,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/rfqs/[id]/negotiation/[inviteId]/attachments": {
    limit: 5,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/rfqs/[id]/negotiation/[inviteId]/attachments/[attachmentId]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/rfqs/[id]/negotiation/[inviteId]/attachments/[attachmentId]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/orders/[id]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/orders/[id]/attachments": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/orders/[id]/attachments/[attachmentId]": {
    limit: 30,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/orders/[id]/divergences": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/orders/[id]/divergences/[divergenceId]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/orders/[id]/receipts": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/orders/[id]/reconciliation": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/orders/[id]/reconciliation": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/orders/[id]/reconciliation/documents/[documentId]": {
    limit: 30,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/orders/[id]/requote": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/offers/export": { limit: 12, windowSeconds: 60, scope: "session" },
  "GET /api/offers/import": { limit: 30, windowSeconds: 60, scope: "ip" },
  "POST /api/offers/import": { limit: 10, windowSeconds: 60, scope: "session" },
  "GET /api/offers/import/jobs": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/offers/import/jobs": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/offers/import/jobs/[id]": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/offers/import/jobs/[id]/reprocess": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/offers/import/mappings": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/offers/import/mappings": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "DELETE /api/offers/import/mappings/[id]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/offers/import/xlsx": { limit: 30, windowSeconds: 60, scope: "ip" },
  "POST /api/offers/import/xlsx/preview": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/ingestion/process": {
    limit: 30,
    windowSeconds: 60,
    scope: "worker",
  },
  "GET /api/lgpd/requests": { limit: 60, windowSeconds: 60, scope: "session" },
  "POST /api/lgpd/requests": { limit: 10, windowSeconds: 60, scope: "session" },
  "GET /api/lgpd/requests/[id]/export": {
    limit: 10,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/lgpd/requests/[id]/anonymize": {
    limit: 5,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/admin/outbox/[id]/requeue": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/notifications/process": {
    limit: 30,
    windowSeconds: 60,
    scope: "worker",
  },
  "PATCH /api/admin/organizations/[id]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/admin/lgpd/requests/[id]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/admin/product-media/[id]": {
    limit: 30,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/products/[id]/media/[mediaId]/file": {
    limit: 120,
    windowSeconds: 60,
    scope: "session",
  },
  "POST /api/products/[id]/media": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/products/[id]/price-history": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "PATCH /api/admin/supplier-profiles/[organizationId]": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/organizations/me": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "PUT /api/organizations/me": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
  "GET /api/supplier-profile/me": {
    limit: 60,
    windowSeconds: 60,
    scope: "session",
  },
  "PUT /api/supplier-profile/me": {
    limit: 20,
    windowSeconds: 60,
    scope: "session",
  },
} as const;

export type RateLimitedRoute = keyof typeof RATE_LIMIT_POLICIES;

function clientIp(request: Request) {
  const ip = magicIp(request.headers);
  return ip && !ip.includes("%") && isIP(ip) ? ip.toLowerCase() : "unknown";
}

export async function rateLimit<R extends Response>(
  route: RateLimitedRoute,
  request: Request,
  run: () => Promise<R> | R,
  token?: string,
): Promise<R | NextResponse> {
  const { limit, windowSeconds, scope } = RATE_LIMIT_POLICIES[route];
  let bucket: Awaited<ReturnType<typeof consumeBucket>>;
  try {
    const ip = clientIp(request);
    const identity =
      scope === "session" ? await getSession(await sessionFromCookie()) : null;
    const inviteId =
      scope === "token" && token
        ? await findRateLimitedInvite(hashMagicToken(token))
        : undefined;
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          route,
          scope === "worker" ? null : ip,
          identity?.organizationId,
          identity?.userId,
          inviteId,
        ]),
      )
      .digest("hex");
    bucket = await consumeBucket(key, limit, windowSeconds);
  } catch {
    return withCorrelationHeader(
      NextResponse.json(
        { error: "Não foi possível concluir a operação." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      ),
      resolveCorrelationId(request),
    );
  }

  const allowed = bucket.attempts <= limit;
  const response = allowed
    ? await run()
    : withCorrelationHeader(
        NextResponse.json(
          {
            error: "Muitas solicitações. Tente novamente mais tarde.",
            code: "RATE_LIMITED",
          },
          { status: 429 },
        ),
        resolveCorrelationId(request),
      );
  if (response.status === 429 && response.headers.has("Retry-After")) {
    return response;
  }
  const reset =
    response.status === 429 && allowed
      ? Math.max(bucket.resetsAt, Date.now() + windowSeconds * 1000)
      : bucket.resetsAt;
  if (!response.headers.get("Cache-Control")?.includes("no-store")) {
    response.headers.set("Cache-Control", "no-store");
  }
  response.headers.set(
    "X-RateLimit-Limit",
    String(response.status === 429 && allowed ? 10 : limit),
  );
  response.headers.set(
    "X-RateLimit-Remaining",
    String(response.status === 429 ? 0 : Math.max(limit - bucket.attempts, 0)),
  );
  response.headers.set("X-RateLimit-Reset", String(Math.ceil(reset / 1000)));
  if (response.status === 429) {
    response.headers.set(
      "Retry-After",
      String(Math.max(1, Math.ceil((reset - Date.now()) / 1000))),
    );
  }
  return response;
}

export function limitRoute<Args extends unknown[], R extends Response>(
  route: RateLimitedRoute,
  handler: (request: Request, ...args: Args) => Promise<R> | R,
) {
  return (request: Request, ...args: Args) =>
    rateLimit(route, request, () => handler(request, ...args));
}
