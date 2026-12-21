// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NegotiationCenter } from "./negotiation-center";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("distinguishes attachment targets posted in the same minute", async () => {
  const createdAt = "2026-12-21T15:15:00Z";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        canWrite: true,
        counterpart: "Fornecedor",
        attachments: [],
        events: [
          {
            id: "a",
            kind: "MESSAGE",
            actorName: "Ana",
            message: "Primeiro documento",
            createdAt,
          },
          {
            id: "b",
            kind: "MESSAGE",
            actorName: "Ana",
            message: "Segundo documento",
            createdAt,
          },
        ],
      }),
    ),
  );
  render(<NegotiationCenter rfqId="rfq" inviteId="invite" />);
  const selector = await screen.findByRole("combobox", {
    name: /Vincular anexo/,
  });
  expect(
    within(selector).getByRole("option", { name: /Ana.*Primeiro documento/ }),
  ).toHaveValue("a");
  expect(
    within(selector).getByRole("option", { name: /Ana.*Segundo documento/ }),
  ).toHaveValue("b");
});
