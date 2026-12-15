// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QuoteForm } from "./quote-form";

afterEach(cleanup);

const baseInvite = {
  id: "inv-1",
  buyerName: "Pet Bem Estar",
  title: "Cotação demo",
  deliveryCep: "90450000",
  deadlineAt: null,
  notes: null,
  status: "PENDING" as const,
  canReply: true,
  items: [
    {
      id: "item-1",
      description: "Luva nitrílica M",
      quantity: "100",
      unit: "UN" as const,
    },
  ],
};

describe("QuoteForm hydration safety", () => {
  it("renders a POST form with submit disabled before client hydration", () => {
    const html = renderToStaticMarkup(
      <QuoteForm invite={baseInvite} endpoint="/api/magic" magicToken="tok" />,
    );
    expect(html).toContain('method="post"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it("enables the submit button after client hydration", () => {
    render(
      <QuoteForm invite={baseInvite} endpoint="/api/magic" magicToken="tok" />,
    );
    const submit = screen.getByRole("button", { name: "Enviar proposta" });
    expect(submit).toBeEnabled();
    expect(submit.closest("form")).toHaveAttribute("method", "post");
  });
});
