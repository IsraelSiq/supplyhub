import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Minhas cotações · SupplyHub" };

export default function CotacoesPage() {
  return (
    <ComingSoon
      title="Minhas cotações"
      description="Monte a cesta, escolha os fornecedores e compare as propostas lado a lado."
      items={[
        "Cesta com itens do catálogo ou itens livres",
        "Enviar para fornecedores escolhidos ou para todos os elegíveis (até 15)",
        "Comparativo com preço por unidade base, frete, faixas de desconto e pagamento",
        "Fechamento com divisão (split) entre fornecedores",
      ]}
      pr="PRs 6, 9 e 10 da Fase 1"
    />
  );
}
