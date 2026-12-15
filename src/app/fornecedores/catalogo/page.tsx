import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { getDb } from "@/db";
import {
  listCategories,
  listOffers,
  listProducts,
  listSuppliers,
} from "@/modules/catalog";
import { SupplierCatalogClient } from "./supplier-catalog-client";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Catálogo do fornecedor · SupplyHub",
};

export default async function FornecedorCatalogoPage() {
  let suppliers: Awaited<ReturnType<typeof listSuppliers>> = [];
  let categories: Awaited<ReturnType<typeof listCategories>> = [];
  let products: Awaited<ReturnType<typeof listProducts>> = [];
  let offers: Awaited<ReturnType<typeof listOffers>> = [];
  let dbError: string | null = null;

  try {
    const db = getDb();
    [suppliers, categories, products] = await Promise.all([
      listSuppliers(db),
      listCategories(db),
      listProducts(db),
    ]);
    if (suppliers[0]) {
      offers = await listOffers(db, {
        supplierOrganizationId: suppliers[0].id,
      });
    }
  } catch (error) {
    console.error("[fornecedores/catalogo]", error);
    dbError =
      "Não foi possível conectar ao PostgreSQL para carregar o catálogo.";
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight">
            Catálogo do fornecedor
          </h1>
          <p className="text-sm text-muted-foreground">
            Cadastre produtos canônicos, gerencie ofertas com preço de
            referência ou sob cotação, faixas de desconto por volume e importe
            em lote via CSV.
          </p>
        </div>
        <Link
          href="/buscar"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Ver busca de produtos
        </Link>
      </div>

      {dbError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          {dbError}
        </div>
      ) : (
        <SupplierCatalogClient
          initialSuppliers={suppliers}
          initialCategories={categories}
          initialProducts={products}
          initialOffers={offers}
        />
      )}
    </div>
  );
}
