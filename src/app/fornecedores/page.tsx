import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata = { title: "Para fornecedores · SupplyHub" };

export default function FornecedoresPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-12">
      <h1 className="text-3xl font-bold">
        Venda para empresas de qualquer segmento
      </h1>
      <p className="text-muted-foreground">
        Cadastre seu catálogo e responda cotações em poucos cliques, até pelo
        celular.
      </p>
      <nav aria-label="Área do fornecedor" className="flex flex-wrap gap-2">
        <Link
          href="/fornecedores/catalogo"
          className={buttonVariants({ variant: "outline" })}
        >
          Meu catálogo
        </Link>
        <Link
          href="/fornecedores/vitrine"
          className={buttonVariants({ variant: "outline" })}
        >
          Vitrine pública
        </Link>
        <Link href="/fornecedores/cotacoes" className={buttonVariants()}>
          Cotações recebidas
        </Link>
        <Link
          href="/fornecedores/pedidos"
          className={buttonVariants({ variant: "outline" })}
        >
          Pedidos recebidos
        </Link>
      </nav>
    </div>
  );
}
