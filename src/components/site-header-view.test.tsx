// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HeaderViewer } from "./account-links";
import { SiteHeaderView } from "./site-header-view";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/",
}));

const supplier: HeaderViewer = {
  userName: "Ana Vendas",
  email: "ana@vetsul.example",
  organizationName: "VetSul",
  organizationStatus: "PENDING",
  isBuyer: false,
  isSupplier: true,
  isPlatformAdmin: false,
  role: "OWNER",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("SiteHeaderView", () => {
  it("mantém os mesmos destinos na navegação de celular e desktop", () => {
    render(<SiteHeaderView viewer={null} />);

    const navigations = screen.getAllByRole("navigation", {
      name: "Navegação principal",
    });
    expect(navigations).toHaveLength(2);
    for (const navigation of navigations) {
      const links = within(navigation).getAllByRole("link");
      expect(links.map((link) => link.getAttribute("href"))).toEqual([
        "/buscar",
        "/segmentos",
        "/cotacoes",
        "/fornecedores",
      ]);
    }
  });

  it("mostra login e cadastro para visitantes", () => {
    render(<SiteHeaderView viewer={null} />);
    expect(screen.getByRole("link", { name: "Entrar" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(
      screen.getByRole("link", { name: "Cadastrar empresa" }),
    ).toHaveAttribute("href", "/cadastro");
  });

  it("mostra o menu da empresa com os atalhos do perfil e sai da sessão", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    render(<SiteHeaderView viewer={supplier} />);
    expect(screen.queryByRole("link", { name: "Entrar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sair" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /VetSul/ }));
    expect(screen.getByText("Em verificação")).toBeInTheDocument();
    const logout = screen.getByRole("button", { name: "Sair" });
    expect(
      screen.getByRole("link", { name: "Meu catálogo" }).closest(".relative"),
    ).toBe(logout.parentElement);
    expect(screen.getByRole("link", { name: "Meu catálogo" })).toHaveAttribute(
      "href",
      "/fornecedores/catalogo",
    );
    expect(
      screen.getByRole("link", { name: "Vitrine pública" }),
    ).toHaveAttribute("href", "/fornecedores/vitrine");
    const menu = screen.getByRole("navigation", { name: "Menu da empresa" });
    expect(
      within(menu).queryByRole("link", { name: "Minhas cotações" }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "Monitor e planos" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(fetch).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("mostra atalhos de comprador e admin conforme o perfil", () => {
    render(
      <SiteHeaderView
        viewer={{
          ...supplier,
          organizationStatus: "ACTIVE",
          isBuyer: true,
          isPlatformAdmin: true,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /VetSul/ }));
    const menu = screen.getByRole("navigation", { name: "Menu da empresa" });
    expect(menu).toHaveTextContent("Comprador");
    expect(menu).toHaveTextContent("Fornecedor");
    expect(screen.getByRole("link", { name: "Pedidos" })).toHaveAttribute(
      "href",
      "/pedidos",
    );
    expect(
      screen.getByRole("link", { name: "Moderação de empresas" }),
    ).toHaveAttribute("href", "/admin/empresas");
    expect(screen.getByText("Admin da plataforma")).toBeInTheDocument();
  });
});
