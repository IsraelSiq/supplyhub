import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildWhatsAppLink,
  eventWhatsAppMessage,
  notificationEventSchema,
} from "@/modules/notifications";

const bodySchema = z.object({
  event: notificationEventSchema,
  phone: z.string().trim().min(1).max(32).nullish(),
});
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: "invalid_body" },
      { status: 400, headers },
    );
  }
  const { event, phone } = body.data;
  const message = eventWhatsAppMessage(event);
  try {
    return NextResponse.json(
      { url: buildWhatsAppLink(phone ?? null, message), message },
      { headers },
    );
  } catch {
    return NextResponse.json(
      { error: "invalid_link_parameters" },
      { status: 400, headers },
    );
  }
}
