import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireSession } from "@/modules/auth-orgs/http";
import { dateTime, layout, panel } from "@/modules/rfq/client";
import { pageError } from "@/modules/rfq/page";
import { listRfqs } from "@/modules/rfq/service";

export const metadata = { title: "Minhas cotações · SupplyHub" };

const status = {
  DRAFT: "Rascunho",
  OPEN: "Aberta",
  CLOSED: "Encerrada",
  CANCELLED: "Cancelada",
  EXPIRED: "Expirada",
};

export default async function CotacoesPage() {
  try {
    const rfqs = await listRfqs(await requireSession());
    return (
      <div className={layout}>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold">Minhas cotações</h1>
          <div className="flex items-center gap-3">
            <Link
              href="/requisicoes"
              className={buttonVariants({ variant: "outline" })}
            >
              Requisições
            </Link>
            <Link
              href="/pedidos"
              className={buttonVariants({ variant: "outline" })}
            >
              Meus pedidos
            </Link>
            <Link href="/cotacoes/nova" className={buttonVariants()}>
              Nova cotação
            </Link>
          </div>
        </header>
        {!rfqs.length && (
          <p>
            Você ainda não tem cotações. Crie uma para começar a comparar
            propostas.
          </p>
        )}
        <ul className="space-y-3">
          {rfqs.map((rfq) => (
            <li key={rfq.id} className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  className="font-semibold underline"
                  href={
                    rfq.status === "DRAFT"
                      ? `/cotacoes/nova?rascunho=${rfq.id}`
                      : `/cotacoes/${rfq.id}`
                  }
                >
                  {rfq.title || "Cotação sem título"}
                </Link>
                {rfq.failedDeliveryCount > 0 && (
                  <Badge variant="destructive">
                    {rfq.failedDeliveryCount === 1
                      ? "1 falha no envio"
                      : `${rfq.failedDeliveryCount} falhas no envio`}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {status[rfq.status]}
                {rfq.deadlineAt &&
                  ` · Respostas até ${dateTime(rfq.deadlineAt)}`}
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
