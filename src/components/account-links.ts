import type { Viewer } from "@/modules/auth-orgs/viewer";

export type HeaderViewer = Pick<
  Viewer,
  | "userName"
  | "email"
  | "organizationName"
  | "organizationStatus"
  | "isBuyer"
  | "isSupplier"
  | "isPlatformAdmin"
  | "role"
>;

export type AccountLinkSection = {
  title: string;
  links: { href: string; label: string }[];
};

export const ROLE_LABELS: Record<HeaderViewer["role"], string> = {
  OWNER: "Proprietário",
  ADMIN: "Administrador",
  BUYER_AGENT: "Comprador",
  SALES_AGENT: "Vendedor",
  VIEWER: "Leitura",
};

export function accountLinkSections(
  viewer: HeaderViewer,
): AccountLinkSection[] {
  const sections: AccountLinkSection[] = [
    {
      title: "Empresa",
      links: [{ href: "/empresa", label: "Perfil da empresa" }],
    },
  ];
  if (viewer.isBuyer) {
    sections.push({
      title: "Comprador",
      links: [
        { href: "/buscar", label: "Buscar produtos" },
        { href: "/requisicoes", label: "Requisições de compra" },
        { href: "/cotacoes", label: "Minhas cotações" },
        { href: "/pedidos", label: "Pedidos" },
      ],
    });
  }
  if (viewer.isSupplier) {
    sections.push({
      title: "Fornecedor",
      links: [
        { href: "/fornecedores/catalogo", label: "Meu catálogo" },
        { href: "/fornecedores/vitrine", label: "Vitrine pública" },
        { href: "/fornecedores", label: "Painel do fornecedor" },
      ],
    });
  }
  if (viewer.isPlatformAdmin) {
    sections.push({
      title: "Admin",
      links: [
        { href: "/admin", label: "Monitor e planos" },
        { href: "/admin/empresas", label: "Moderação de empresas" },
        { href: "/admin/categorias", label: "Categorias e restrições" },
      ],
    });
  }
  return sections;
}
