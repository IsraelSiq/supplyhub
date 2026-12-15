import { describe, expect, it } from "vitest";
import { renderNotificationEmail } from "./email-templates";
import { eventExamples } from "./fixtures.test-support";

describe("renderNotificationEmail", () => {
  it.each([
    [
      eventExamples[0],
      "Convite para cotação",
      "com 3 itens",
      "Responder à cotação",
    ],
    [
      eventExamples[1],
      "Nova proposta recebida",
      "cotação COT-42",
      "Consultar proposta",
    ],
    [eventExamples[2], "Pedido fechado", "pedido PED-42", "Acompanhar pedido"],
  ] as const)(
    "renders a subject and both bodies for %j",
    (event, subject, content, action) => {
      const email = renderNotificationEmail(event);
      expect(email.subject).toContain(subject);
      expect(email.text).toContain(content);
      expect(email.text).toContain(`${action}: ${event.payload.link}`);
      expect(email.html).toContain(content);
      expect(email.html).toContain(
        `href="${event.payload.link}">${action}</a>`,
      );
    },
  );

  it("escapes text and link parameters in HTML without escaping the text version", () => {
    const event = {
      ...eventExamples[0],
      payload: {
        ...eventExamples[0].payload,
        supplierName: "<b>&'\"",
        link: "https://supplyhub.example/r/sample?a=x&b=y",
        itemCount: 1,
      },
    };
    const email = renderNotificationEmail(event);
    expect(email.html).toContain("Olá, &lt;b&gt;&amp;&#39;&quot;!");
    expect(email.html).toContain("?a=x&amp;b=y");
    expect(email.text).toContain(event.payload.supplierName);
    expect(email.text).toContain("1 item.");
  });
});
