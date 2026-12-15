import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Para fornecedores · SupplyHub" };

export default function FornecedoresPage() {
  return (
    <ComingSoon
      title="Venda para empresas de qualquer segmento"
      description="Cadastre seu catálogo e responda cotações em poucos cliques, até pelo celular."
      items={[
        "Cadastro por CNPJ e áreas atendidas (Brasil, UFs, cidades ou faixas de CEP)",
        "Catálogo manual ou por CSV, com preço de referência ou sob cotação",
        "Aviso de nova cotação por e-mail, com link fácil para abrir no WhatsApp",
        "Resposta com frete, prazo, pedido mínimo, descontos por quantidade e pagamento B2B",
      ]}
      pr="PRs 2, 4, 7 e 8 da Fase 1"
    />
  );
}
