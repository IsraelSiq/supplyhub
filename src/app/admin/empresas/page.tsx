import Link from "next/link";
import { getDb } from "@/db";
import {
  ORGANIZATION_STATUS_LABELS,
  listOrganizationsForModeration,
  type ModerationRow,
  type OrganizationStatus,
} from "@/modules/admin";
import { cn } from "@/lib/utils";
import { adminGuard } from "../guard";
import { ModerationTable } from "./moderation-table";

export const dynamic = "force-dynamic";
export const metadata = { title: "Moderação de empresas · Admin · SupplyHub" };

const PAGE_SIZE = 50;

const STATUS_FILTERS: { value: OrganizationStatus | ""; label: string }[] = [
  { value: "", label: "Todas" },
  { value: "PENDING", label: ORGANIZATION_STATUS_LABELS.PENDING },
  { value: "ACTIVE", label: "Ativas" },
  { value: "SUSPENDED", label: "Suspensas" },
];

export default async function AdminEmpresasPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const guard = await adminGuard();
  if ("denied" in guard) return guard.denied;

  const params = await searchParams;
  const status = STATUS_FILTERS.some(
    (filter) => filter.value && filter.value === params.status,
  )
    ? (params.status as OrganizationStatus)
    : undefined;
  const query = params.q?.slice(0, 120) ?? "";
  const page = Math.max(1, Math.floor(Number(params.page)) || 1);
  const pageHref = (target: number) =>
    `/admin/empresas?${new URLSearchParams({
      ...(status && { status }),
      ...(query && { q: query }),
      page: String(target),
    })}`;

  let rows: ModerationRow[] = [];
  let dbError = false;
  let hasNext = false;
  try {
    rows = await listOrganizationsForModeration(getDb(), {
      status,
      query,
      limit: PAGE_SIZE + 1,
      offset: (page - 1) * PAGE_SIZE,
    });
    hasNext = rows.length > PAGE_SIZE;
    rows = rows.slice(0, PAGE_SIZE);
  } catch (error) {
    console.error("[admin/empresas]", error);
    dbError = true;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">
          Moderação de empresas
        </h1>
        <p className="text-sm text-muted-foreground">
          Aprove novos cadastros PJ, acompanhe o status de verificação
          documental e suspenda empresas que violem as regras da plataforma.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((filter) => {
          const href = new URLSearchParams({
            ...(filter.value && { status: filter.value }),
            ...(query && { q: query }),
          }).toString();
          const active = (status ?? "") === filter.value;
          return (
            <Link
              key={filter.label}
              href={`/admin/empresas${href ? `?${href}` : ""}`}
              aria-current={active ? "true" : undefined}
              className={cn(
                "rounded-full border px-3 py-1 text-sm",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "hover:bg-muted",
              )}
            >
              {filter.label}
            </Link>
          );
        })}
        <form
          className="ml-auto flex w-full gap-2 sm:w-auto"
          action="/admin/empresas"
        >
          {status && <input type="hidden" name="status" value={status} />}
          <input
            name="q"
            defaultValue={query}
            placeholder="Razão social, fantasia ou CNPJ"
            aria-label="Buscar empresa"
            className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2.5 text-sm sm:w-64"
          />
          <button
            type="submit"
            className="h-8 rounded-lg border px-3 text-sm hover:bg-muted"
          >
            Buscar
          </button>
        </form>
      </div>

      {dbError ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          Não foi possível carregar as empresas. Tente novamente em instantes.
        </div>
      ) : (
        <>
          <ModerationTable
            rows={rows}
            currentOrganizationId={guard.viewer.organizationId}
          />
          {(page > 1 || hasNext) && (
            <nav
              aria-label="Paginação"
              className="flex items-center justify-between text-sm"
            >
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className="hover:underline">
                  ← Página anterior
                </Link>
              ) : (
                <span />
              )}
              <span className="text-muted-foreground">Página {page}</span>
              {hasNext ? (
                <Link href={pageHref(page + 1)} className="hover:underline">
                  Próxima página →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
