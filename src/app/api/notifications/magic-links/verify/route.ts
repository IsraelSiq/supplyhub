import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import {
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications";
import { rateLimit } from "@/modules/platform/rate-limit";
import { magicIp } from "@/modules/rfq/http";

const bodySchema = z.object({ token: z.string().max(256) });
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const correlationId = resolveCorrelationId(request);
  return runWithCorrelationId(correlationId, async () => {
    if (!process.env.DATABASE_URL) {
      return withCorrelationHeader(
        NextResponse.json(
          { error: "not_configured" },
          { status: 503, headers },
        ),
        correlationId,
      );
    }
    const body = bodySchema.safeParse(await request.json().catch(() => null));
    return rateLimit(
      "POST /api/notifications/magic-links/verify",
      request,
      async () => {
        if (!body.success) {
          return withCorrelationHeader(
            NextResponse.json(
              { error: "invalid_body" },
              { status: 400, headers },
            ),
            correlationId,
          );
        }
        try {
          const service = new MagicTokenService(
            createDrizzleMagicTokenStore(getDb(), correlationId),
          );
          const result = await service.verifyToken(
            body.data.token,
            magicIp(request.headers),
          );
          if (result.ok) {
            return withCorrelationHeader(
              NextResponse.json(result.invite, { headers }),
              correlationId,
            );
          }
          const status =
            result.reason === "rate_limited"
              ? 429
              : result.reason === "invalid"
                ? 401
                : 410;
          return withCorrelationHeader(
            NextResponse.json({ error: result.reason }, { status, headers }),
            correlationId,
          );
        } catch {
          return withCorrelationHeader(
            NextResponse.json(
              { error: "unavailable" },
              { status: 503, headers },
            ),
            correlationId,
          );
        }
      },
      body.data?.token,
    );
  });
}
