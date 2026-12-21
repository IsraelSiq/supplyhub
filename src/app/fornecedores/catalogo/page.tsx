import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { getDb } from "@/db";
import {
  listCategories,
  listOffers,
  listProducts,
  listSuppliers,
} from "@/modules/catalog";
import { canManageSupplierCatalog } from "@/modules/catalog/access";
import { AuthError } from "@/modules/auth-orgs/errors";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { requireViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { SupplierCatalogClient } from "./supplier-catalog-client";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Catálogo do fornecedor · SupplyHub",
};

export default async function FornecedorCatalogoPage() {
  let viewer: Viewer | null = null;
  let sessionError = false;
  let blockedMessage: string | null = null;
  try {
    viewer = await requireViewer();
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AuthError && error.status === 401) {
      redirect("/login");
    }
    if (error instanceof AuthError && error.status === 403) {
      blockedMessage = error.message;
    } else {
      console.error("[fornecedores/catalogo]", error);
      sessionError = true;
    }
  }
  if (blockedMessage) {
    return (
      <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
        <h1 className="text-2xl font-semibold">Acesso bloqueado</h1>
        <p className="text-muted-foreground">{blockedMessage}</p>
      </div>
    );
  }
  if (!viewer && !sessionError) redirect("/login");
  if (viewer && !canManageSupplierCatalog(viewer)) {
    return (
      <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
        <h1 className="text-2xl font-semibold">Acesso restrito</h1>
        <p className="text-muted-foreground">
          {viewer.isSupplier
            ? "Seu papel na empresa não permite gerenciar o catálogo. Peça acesso a um proprietário ou administrador."
            : "O catálogo é exclusivo de empresas fornecedoras. Ative o perfil de fornecedor no perfil da empresa."}
        </p>
        <Link
          href="/empresa"
          className={buttonVariants({ variant: "outline" })}
        >
          Ir para o perfil da empresa
        </Link>
      </div>
    );
  }

  let suppliers: Awaited<ReturnType<typeof listSuppliers>> = [];
  let categories: Awaited<ReturnType<typeof listCategories>> = [];
  let products: Awaited<ReturnType<typeof listProducts>> = [];
  let offers: Awaited<ReturnType<typeof listOffers>> = [];
  let dbError: string | null = null;

  try {
    if (!viewer) throw new Error("Sessão indisponível.");
    const organizationId = viewer.organizationId;
    const db = getDb();
    [suppliers, categories, products, offers] = await Promise.all([
      listSuppliers(db).then((rows) =>
        rows.filter((supplier) => supplier.id === organizationId),
      ),
      listCategories(db),
      listProducts(db),
      withTenant(viewer, "company:read", (tx) => listOffers(tx)),
    ]);
  } catch (error) {
    console.error("[fornecedores/catalogo]", error);
    dbError =
      "Não foi possível carregar o catálogo. Tente novamente em instantes.";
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
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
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
