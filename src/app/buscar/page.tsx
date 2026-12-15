import Link from "next/link";
import { ProductCard } from "@/components/product-card";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { seedSegments } from "@/db/seed-data";
import { searchPreviewProducts } from "@/lib/catalog-preview";

export const metadata = { title: "Buscar produtos · SupplyHub" };

export default async function BuscarPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; segmento?: string }>;
}) {
  const { q = "", segmento } = await searchParams;
  const results = searchPreviewProducts(q, segmento);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">Buscar produtos</h1>
        <p className="text-sm text-muted-foreground">
          Prévia com o catálogo de exemplo. A busca completa (tolerante a erros,
          filtros e EAN) chega no PR 5.
        </p>
      </div>
      <form className="flex max-w-xl gap-2">
        <Input
          name="q"
          defaultValue={q}
          placeholder="O que você precisa cotar?"
          aria-label="Buscar produtos"
          className="h-10"
        />
        {segmento && <input type="hidden" name="segmento" value={segmento} />}
        <button type="submit" className={buttonVariants() + " h-10 px-4"}>
          Buscar
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <Link
          href={q ? `/buscar?q=${encodeURIComponent(q)}` : "/buscar"}
          className={buttonVariants({
            variant: segmento ? "outline" : "secondary",
            size: "sm",
          })}
        >
          Todos os segmentos
        </Link>
        {seedSegments.map((segment) => (
          <Link
            key={segment.slug}
            href={`/buscar?segmento=${segment.slug}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
            className={buttonVariants({
              variant: segmento === segment.slug ? "secondary" : "outline",
              size: "sm",
            })}
          >
            {segment.name}
          </Link>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {results.length} produto(s) encontrado(s)
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {results.map((product) => (
          <ProductCard key={product.key} product={product} />
        ))}
      </div>
    </div>
  );
}
