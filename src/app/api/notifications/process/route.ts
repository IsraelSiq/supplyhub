import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  createDrizzleMagicTokenStore,
  createDrizzleOutboxStore,
  createEmailAdapter,
  MagicTokenService,
  notificationLinkSchema,
  OutboxDispatcher,
  type EmailAdapter,
} from "@/modules/notifications";

const headers = { "Cache-Control": "no-store" };

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function POST(request: Request) {
  const env = process.env;
  if (
    !env.DATABASE_URL ||
    !env.NOTIFICATIONS_PROCESS_SECRET ||
    env.NOTIFICATIONS_PROCESS_SECRET.length < 32
  ) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503, headers },
    );
  }
  if (
    !timingSafeEqual(
      digest(request.headers.get("authorization") ?? ""),
      digest(`Bearer ${env.NOTIFICATIONS_PROCESS_SECRET}`),
    )
  ) {
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers },
    );
  }

  try {
    const db = getDb();
    const tokens = new MagicTokenService(createDrizzleMagicTokenStore(db));
    let email: EmailAdapter | undefined;
    const dispatcher = new OutboxDispatcher(createDrizzleOutboxStore(db), {
      email: {
        send(message) {
          email ??= createEmailAdapter();
          return email.send(message);
        },
      },
      async makeInviteLink(inviteId) {
        const secret = env.NOTIFICATIONS_MAGIC_SECRET;
        const origin = notificationLinkSchema.parse(env.NEXT_PUBLIC_APP_URL);
        if (
          !secret ||
          (env.NODE_ENV === "production" && !origin.startsWith("https://"))
        ) {
          throw new Error("Entrega de links mágicos não configurada.");
        }
        const { token } = await tokens.issueDeliveryToken(inviteId, secret);
        return new URL(`/r/${token}`, origin).href;
      },
    });
    return NextResponse.json(
      { results: await dispatcher.processPending() },
      { headers },
    );
  } catch {
    return NextResponse.json(
      { error: "unavailable" },
      { status: 503, headers },
    );
  }
}
