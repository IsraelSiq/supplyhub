import { describe, expect, it } from "vitest";
import {
  buildEventWhatsAppLink,
  buildWhatsAppLink,
  normalizeBrazilianPhone,
  rfqInviteWhatsAppMessage,
} from "./whatsapp";
import { eventExamples } from "./fixtures.test-support";

describe("normalizeBrazilianPhone", () => {
  it("adds the Brazil country code", () => {
    expect(normalizeBrazilianPhone("(51) 99999-0001")).toBe("5551999990001");
    expect(normalizeBrazilianPhone("+55 11 3333-4444")).toBe("551133334444");
  });

  it("rejects invalid numbers", () => {
    expect(() => normalizeBrazilianPhone("123")).toThrow();
  });
});

describe("buildWhatsAppLink", () => {
  it("builds a wa.me link with an encoded message", () => {
    expect(buildWhatsAppLink("51999990001", "Olá, tudo bem?")).toBe(
      "https://wa.me/5551999990001?text=Ol%C3%A1%2C%20tudo%20bem%3F",
    );
  });

  it("lets the user pick the contact when no phone is known", () => {
    expect(buildWhatsAppLink(null, "oi")).toBe("https://wa.me/?text=oi");
  });
});

describe("rfqInviteWhatsAppMessage", () => {
  it("includes supplier, buyer, item count and link", () => {
    const message = rfqInviteWhatsAppMessage({
      supplierName: "VetSul",
      buyerName: "Pet Bem Estar",
      itemCount: 3,
      link: "https://supplyhub.example/r/abc",
    });
    expect(message).toContain("VetSul");
    expect(message).toContain("Pet Bem Estar enviou uma cotação com 3 itens");
    expect(message).toContain("https://supplyhub.example/r/abc");
  });
});

describe("buildEventWhatsAppLink", () => {
  it.each([
    [eventExamples[0], "enviou uma cotação com 3 itens"],
    [eventExamples[1], "nova proposta para a cotação COT-42"],
    [eventExamples[2], "O pedido PED-42 foi confirmado"],
  ] as const)(
    "builds the link and Portuguese message for %j",
    (event, expected) => {
      const url = new URL(buildEventWhatsAppLink(event, "(51) 99999-0001"));
      expect(url.origin).toBe("https://wa.me");
      expect(url.pathname).toBe("/5551999990001");
      expect(url.searchParams.get("text")).toContain(expected);
      expect(url.searchParams.get("text")).toContain(event.payload.link);
    },
  );

  it("omits the number if none was entered and rejects an invalid number", () => {
    expect(new URL(buildEventWhatsAppLink(eventExamples[0])).pathname).toBe(
      "/",
    );
    expect(() => buildEventWhatsAppLink(eventExamples[0], "123")).toThrow();
  });
});
