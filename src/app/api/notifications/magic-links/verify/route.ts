import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import {
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications";

const bodySchema = z.object({ token: z.string().max(256) });
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503, headers },
    );
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: "invalid_body" },
      { status: 400, headers },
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
      createDrizzleMagicTokenStore(getDb()),
    );
    const result = await service.verifyToken(body.data.token, ip);
    if (result.ok) return NextResponse.json(result.invite, { headers });
    const status =
      result.reason === "rate_limited"
        ? 429
        : result.reason === "invalid"
          ? 401
          : 410;
    return NextResponse.json({ error: result.reason }, { status, headers });
  } catch {
    return NextResponse.json(
      { error: "unavailable" },
      { status: 503, headers },
    );
  }
}
