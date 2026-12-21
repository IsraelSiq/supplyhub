// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthForm } from "./auth-form";
import { buildAuthHref, sanitizeReturnPath } from "./redirect";

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

afterEach(() => {
  cleanup();
  replaceMock.mockReset();
  refreshMock.mockReset();
  vi.restoreAllMocks();
});

describe("sanitizeReturnPath", () => {
  it("accepts safe internal paths with query params and rejects external or protocol-relative URLs", () => {
    expect(
      sanitizeReturnPath(
        "/produtos/11111111-1111-4111-8111-111111111111?uf=SP&q=papel",
      ),
    ).toBe("/produtos/11111111-1111-4111-8111-111111111111?uf=SP&q=papel");
    expect(sanitizeReturnPath("https://evil.example/phish")).toBe("/empresa");
    expect(sanitizeReturnPath("//evil.example/phish")).toBe("/empresa");
    expect(sanitizeReturnPath("/\\evil.example")).toBe("/empresa");
    expect(sanitizeReturnPath("/login?next=/empresa")).toBe("/empresa");
    expect(sanitizeReturnPath("/cadastro")).toBe("/empresa");
    expect(sanitizeReturnPath(undefined)).toBe("/empresa");
  });

  it("builds auth links preserving a valid next path", () => {
    expect(buildAuthHref("/login", "/produtos/abc?uf=SP")).toBe(
      "/login?next=%2Fprodutos%2Fabc%3Fuf%3DSP",
    );
    expect(buildAuthHref("/cadastro", "https://evil.example")).toBe(
      "/cadastro",
    );
  });
});

describe("AuthForm return redirect", () => {
  it("redirects back to nextPath after login and preserves next on the register link", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const productPath = "/produtos/11111111-1111-4111-8111-111111111111?uf=SP";
    render(<AuthForm nextPath={productPath} />);

    expect(
      screen.getByRole("link", { name: "Cadastrar minha empresa" }),
    ).toHaveAttribute(
      "href",
      `/cadastro?next=${encodeURIComponent(productPath)}`,
    );

    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "carla@petbemestar.example" },
    });
    fireEvent.change(screen.getByLabelText("Senha"), {
      target: { value: "SupplyHubDemo2026!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(productPath);
      expect(refreshMock).toHaveBeenCalled();
    });
  });
});
