export type DomainModule = {
  slug: string;
  name: string;
  description: string;
  phase1Pr: number | null;
};

// The 8 domains of the modular monolith (see docs/blueprint.md, section 4).
export const domainModules: DomainModule[] = [
  {
    slug: "auth-orgs",
    name: "Empresas e acesso",
    description: "Cadastro PJ, usuários, RBAC e RLS.",
    phase1Pr: 2,
  },
  {
    slug: "catalog",
    name: "Catálogo",
    description: "Segmentos, categorias, produtos, ofertas e busca.",
    phase1Pr: 3,
  },
  {
    slug: "matching",
    name: "Fornecedores elegíveis",
    description: "Quem atende o CEP/UF e os itens da cesta.",
    phase1Pr: 6,
  },
  {
    slug: "rfq",
    name: "Cotações",
    description: "Cesta, disparo direcionado ou para todos e comparativo.",
    phase1Pr: 6,
  },
  {
    slug: "notifications",
    name: "Notificações",
    description: "Outbox, e-mail e link fácil para WhatsApp.",
    phase1Pr: 7,
  },
  {
    slug: "quotes",
    name: "Propostas",
    description: "Resposta do fornecedor: preço, faixas, frete e pagamento.",
    phase1Pr: 8,
  },
  {
    slug: "orders",
    name: "Pedidos",
    description: "Fechamento com split e acompanhamento de status.",
    phase1Pr: 10,
  },
  {
    slug: "compliance",
    name: "Venda restrita",
    description: "Documentos exigidos para itens regulados (Fase 2).",
    phase1Pr: null,
  },
];
