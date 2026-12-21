import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireSession } from "@/modules/auth-orgs/http";
import {
  listRequisitions,
  listRequisitionsFilter,
  REQUISITION_STATUSES,
  type RequisitionStatus,
} from "@/modules/requisitions";
import {
  STATUS_BADGE_VARIANTS,
  STATUS_LABELS,
  URGENCY_LABELS,
} from "@/modules/requisitions/labels";
import { dateTime, layout, panel } from "@/modules/rfq/client";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Requisições de compra · SupplyHub" };

export default async function RequisicoesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  try {
    const params = await searchParams;
    const parsed = listRequisitionsFilter.safeParse({
      status: params.status || undefined,
    });
    const activeStatus: RequisitionStatus | undefined = parsed.success
      ? parsed.data.status
      : undefined;

    const { requisitions, capabilities } = await listRequisitions(
      await requireSession(),
      { status: activeStatus },
    );

    return (
      <div className={layout}>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">Requisições de compra</h1>
            <p className="text-muted-foreground">
              Registre demandas internas, aprove por papel e converta em cotação
              sem duplicar itens.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/cotacoes"
              className={buttonVariants({ variant: "outline" })}
            >
              Minhas cotações
            </Link>
            {capabilities.canCreate && (
              <Link href="/requisicoes/nova" className={buttonVariants()}>
                Nova requisição
              </Link>
            )}
          </div>
        </header>

        <nav className="flex flex-wrap gap-2" aria-label="Filtrar por status">
          <Link
            href="/requisicoes"
            className={buttonVariants({
              variant: activeStatus ? "outline" : "default",
              size: "sm",
            })}
          >
            Todas
          </Link>
          {REQUISITION_STATUSES.map((status) => (
            <Link
              key={status}
              href={`/requisicoes?status=${status}`}
              className={buttonVariants({
                variant: activeStatus === status ? "default" : "outline",
                size: "sm",
              })}
            >
              {STATUS_LABELS[status]}
            </Link>
          ))}
        </nav>

        {!requisitions.length && (
          <p className="text-muted-foreground">
            Nenhuma requisição encontrada para este filtro.
          </p>
        )}

        <ul className="space-y-3">
          {requisitions.map((req) => (
            <li key={req.id} className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/requisicoes/${req.id}`}
                  className="font-semibold underline"
                >
                  {req.title}
                </Link>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{URGENCY_LABELS[req.urgency]}</Badge>
                  <Badge variant={STATUS_BADGE_VARIANTS[req.status]}>
                    {STATUS_LABELS[req.status]}
                  </Badge>
                </div>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Solicitante: {req.requesterName} · {req.itemCount}{" "}
                {req.itemCount === 1 ? "item" : "itens"}
                {req.costCenter ? ` · Centro de custo: ${req.costCenter}` : ""}
                {` · Criada em ${dateTime(req.createdAt)}`}
              </p>
            </li>
          ))}
        </ul>
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
