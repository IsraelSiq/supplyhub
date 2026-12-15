import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CatalogQuoteLink({
  productId,
  supplier,
  className,
}: {
  productId: string;
  supplier?: { supplierOrganizationId: string; supplierName: string };
  className?: string;
}) {
  const params = new URLSearchParams({ produto: productId });
  if (supplier) params.set("fornecedor", supplier.supplierOrganizationId);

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
