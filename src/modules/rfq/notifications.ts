import { z } from "zod";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { Transaction } from "@/modules/auth-orgs/session";
import {
  createDrizzleOutboxStore,
  notificationLinkSchema,
  OutboxService,
  type OutboxEventInput,
} from "@/modules/notifications";

export function appLink(path: string) {
  const origin = notificationLinkSchema.safeParse(
    process.env.NEXT_PUBLIC_APP_URL ??
      (process.env.NODE_ENV === "production"
        ? undefined
        : "http://localhost:3000"),
  );
  if (
    !origin.success ||
    (process.env.NODE_ENV === "production" &&
      !origin.data.startsWith("https://"))
  )
    throw new AuthError(503, "URL pública de notificações não configurada.");
  return new URL(path, origin.data).href;
}

export function enqueueEmail(
  tx: Transaction,
  email: string | null,
  input: OutboxEventInput,
) {
  const recipient = z.email().safeParse(email);
  if (!recipient.success) return;
  return new OutboxService(createDrizzleOutboxStore(tx)).enqueue({
    ...input,
    channel: "EMAIL",
    recipientEmail: recipient.data,
  });
}
