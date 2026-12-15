import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EmailTemplate } from "./email-templates";

export type EmailMessage = EmailTemplate & {
  to: string;
  idempotencyKey?: string;
};

export interface EmailAdapter {
  send(
    message: EmailMessage,
  ): Promise<{ id: string; provider: "resend" | "sink" }>;
}

export class ResendDeliveryError extends Error {}

export class ResendEmailAdapter implements EmailAdapter {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly request: typeof fetch = fetch,
  ) {}

  async send({ to, subject, html, text, idempotencyKey }: EmailMessage) {
    try {
      const response = await this.request("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify({
          from: this.from,
          to: [to],
          subject,
          html,
          text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new ResendDeliveryError(
          `Resend retornou HTTP ${response.status}.`,
        );
      }
      const { id } = z
        .object({ id: z.string().min(1) })
        .parse(await response.json());
      return { id, provider: "resend" as const };
    } catch (error) {
      if (error instanceof ResendDeliveryError) throw error;
      throw new ResendDeliveryError(
        "Não foi possível confirmar o envio pela Resend.",
      );
    }
  }
}

export class InMemoryEmailSink implements EmailAdapter {
  readonly messages: (EmailMessage & { id: string })[] = [];

  async send(message: EmailMessage) {
    const existing = message.idempotencyKey
      ? this.messages.find(
          (saved) => saved.idempotencyKey === message.idempotencyKey,
        )
      : undefined;
    const id = existing?.id ?? randomUUID();
    if (!existing) this.messages.push({ ...message, id });
    return { id, provider: "sink" as const };
  }
}

export function createEmailAdapter(
  env: Record<string, string | undefined> = process.env,
): EmailAdapter {
  if (!env.RESEND_API_KEY) {
    if (env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY não configurada.");
    }
    return new InMemoryEmailSink();
  }
  if (!env.RESEND_FROM_EMAIL)
    throw new Error("RESEND_FROM_EMAIL não configurado.");
  return new ResendEmailAdapter(env.RESEND_API_KEY, env.RESEND_FROM_EMAIL);
}
