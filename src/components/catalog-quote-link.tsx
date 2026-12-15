import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ResolvedBuyerLocation } from "@/modules/catalog/coverage";

export function CatalogQuoteLink({
  productId,
  supplier,
  delivery,
  className,
}: {
  productId: string;
  supplier?: { supplierOrganizationId: string; supplierName: string };
  delivery: ResolvedBuyerLocation;
  className?: string;
}) {
  const params = new URLSearchParams({ produto: productId });
  if (supplier) params.set("fornecedor", supplier.supplierOrganizationId);
  if (delivery.cep) params.set("cep", delivery.cep);
  if (delivery.state) params.set("uf", delivery.state);
  if (delivery.city) params.set("cidade", delivery.city);

  return (
    <Link
      href={`/cotacoes/nova?${params}`}
      prefetch={false}
      aria-label={
        supplier ? `Solicitar cotação com ${supplier.supplierName}` : undefined
      }
      className={cn(buttonVariants({ size: "sm" }), className)}
    >
      Solicitar cotação
    </Link>
  );
}
