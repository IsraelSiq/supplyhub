// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RestrictedBadge } from "./restricted-badge";

describe("RestrictedBadge", () => {
  it("shows the label and the required documents on hover", () => {
    render(<RestrictedBadge requiredDocs={["CRMV", "ALVARA"]} />);
    const badge = screen.getByText("Venda restrita");
    expect(badge).toBeInTheDocument();
    expect(badge.closest("[title]")).toHaveAttribute(
      "title",
      "Exige: Registro no CRMV, Alvará sanitário",
    );
  });
});
