// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import NotFound from "./not-found";

afterEach(cleanup);

it("explica em português como sair da página não encontrada", () => {
  render(<NotFound />);
  expect(
    screen.getByRole("heading", { name: "Página não encontrada" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Voltar ao início" }),
  ).toHaveAttribute("href", "/");
});
