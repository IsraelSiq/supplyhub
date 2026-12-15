import { describe, expect, it } from "vitest";
import {
  buildWhatsAppLink,
  normalizeBrazilianPhone,
  rfqInviteWhatsAppMessage,
} from "./whatsapp";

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
