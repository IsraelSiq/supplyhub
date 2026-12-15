import { describe, expect, it, vi } from "vitest";
import {
  createEmailAdapter,
  InMemoryEmailSink,
  ResendEmailAdapter,
} from "./resend-adapter";

const message = {
  to: "vet@example.test",
  subject: "Cotação",
  html: "<p>Convite</p>",
  text: "Convite",
  idempotencyKey: "event-1",
};

describe("ResendEmailAdapter", () => {
  it("posts both message formats with stable idempotency", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ id: "mail-1" }));
    const adapter = new ResendEmailAdapter(
      "re_test",
      "SupplyHub <envios@example.test>",
      request,
    );
    await expect(adapter.send(message)).resolves.toEqual({
      id: "mail-1",
      provider: "resend",
    });
    expect(request).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer re_test",
          "Content-Type": "application/json",
          "Idempotency-Key": "event-1",
        },
        body: JSON.stringify({
          from: "SupplyHub <envios@example.test>",
          to: [message.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
      }),
    );
  });

  it("does not surface provider response bodies or transport errors", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("private body", { status: 429 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockRejectedValueOnce(new Error("private body"));
    const adapter = new ResendEmailAdapter(
      "re_test",
      "envios@example.test",
      request,
    );
    await expect(adapter.send(message)).rejects.toThrow(
      "Resend retornou HTTP 429.",
    );
    await expect(adapter.send(message)).rejects.toThrow(
      "Não foi possível confirmar o envio",
    );
    await expect(adapter.send(message)).rejects.toThrow(
      "Não foi possível confirmar o envio",
    );
  });
});

describe("createEmailAdapter", () => {
  it("uses an initially empty local sink with no key and deduplicates sends", async () => {
    const sink = createEmailAdapter({ NODE_ENV: "test" });
    expect(sink).toBeInstanceOf(InMemoryEmailSink);
    if (!(sink instanceof InMemoryEmailSink))
      throw new Error("Unexpected adapter");
    expect(sink.messages).toEqual([]);
    const receipt = await sink.send(message);
    expect(receipt.provider).toBe("sink");
    await expect(sink.send(message)).resolves.toEqual(receipt);
    expect(sink.messages).toEqual([{ ...message, id: receipt.id }]);
  });

  it("uses a configured sender and fails closed on missing production credentials", () => {
    expect(
      createEmailAdapter({
        RESEND_API_KEY: "re_test",
        RESEND_FROM_EMAIL: "envios@example.test",
      }),
    ).toBeInstanceOf(ResendEmailAdapter);
    expect(() => createEmailAdapter({ NODE_ENV: "production" })).toThrow(
      "RESEND_API_KEY",
    );
    expect(() => createEmailAdapter({ RESEND_API_KEY: "re_test" })).toThrow(
      "RESEND_FROM_EMAIL",
    );
  });
});
