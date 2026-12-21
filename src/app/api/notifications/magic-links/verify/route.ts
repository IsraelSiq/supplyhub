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
    if (!body.success) {
      return withCorrelationHeader(
        NextResponse.json({ error: "invalid_body" }, { status: 400, headers }),
        correlationId,
      );
    }
    try {
      const ip =
        process.env.VERCEL === "1"
          ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
          : process.env.TRUST_PROXY === "1"
            ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
              request.headers.get("x-real-ip")?.trim()
            : undefined;
      const service = new MagicTokenService(
        createDrizzleMagicTokenStore(getDb(), correlationId),
      );
      const result = await service.verifyToken(body.data.token, ip);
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
        NextResponse.json({ error: "unavailable" }, { status: 503, headers }),
        correlationId,
      );
    }
  });
}
