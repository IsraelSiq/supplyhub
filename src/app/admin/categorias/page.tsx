import { getDb } from "@/db";
import { listCategories, listSegments } from "@/modules/catalog";
import { adminGuard } from "../guard";
import { CategoriesAdminClient } from "./categories-admin-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gestão de categorias · Admin · SupplyHub" };

export default async function AdminCategoriasPage() {
  const guard = await adminGuard();
  if ("denied" in guard) return guard.denied;

  let segments: Awaited<ReturnType<typeof listSegments>> = [];
  let categories: Awaited<ReturnType<typeof listCategories>> = [];
  let dbError: string | null = null;

  try {
    const db = getDb();
    [segments, categories] = await Promise.all([
      listSegments(db),
      listCategories(db),
    ]);
  } catch (error) {
    console.error("[admin/categorias]", error);
    dbError =
      "Não foi possível carregar as categorias. Tente novamente em instantes.";
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">
          Árvore de categorias e atributos
        </h1>
        <p className="text-sm text-muted-foreground">
          Gerencie a árvore multi-segmento, o schema de atributos técnicos
          (JSONB) e as regras opcionais de venda restrita por categoria.
        </p>
      </div>

      {dbError ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          {dbError}
        </div>
      ) : (
        <CategoriesAdminClient
          initialSegments={segments}
          initialCategories={categories}
        />
      )}
    </div>
  );
}
