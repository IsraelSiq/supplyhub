import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveCorrelationId, withCorrelationHeader } from "@/modules/audit";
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
  const correlationId = resolveCorrelationId(request);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return withCorrelationHeader(
      NextResponse.json({ error: "invalid_body" }, { status: 400, headers }),
      correlationId,
    );
  }
  const { event, phone } = body.data;
  const message = eventWhatsAppMessage(event);
  try {
    return withCorrelationHeader(
      NextResponse.json(
        { url: buildWhatsAppLink(phone ?? null, message), message },
        { headers },
      ),
      correlationId,
    );
  } catch {
    return withCorrelationHeader(
      NextResponse.json(
        { error: "invalid_link_parameters" },
        { status: 400, headers },
      ),
      correlationId,
    );
  }
}
