import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireSession } from "@/modules/auth-orgs/http";
import { getRequisition } from "@/modules/requisitions";
import {
  EVENT_LABELS,
  STATUS_BADGE_VARIANTS,
  STATUS_LABELS,
  URGENCY_LABELS,
} from "@/modules/requisitions/labels";
import { RequisitionActions } from "@/modules/requisitions/requisition-actions";
import { dateTime, layout, panel } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Detalhe da requisição · SupplyHub" };

export default async function RequisicaoDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  try {
    const { id } = await params;
    const { requisition, items, events, capabilities } = await getRequisition(
      await requireSession(),
      requestId(id),
    );

    return (
      <div className={layout}>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={STATUS_BADGE_VARIANTS[requisition.status]}>
                {STATUS_LABELS[requisition.status]}
              </Badge>
              <Badge variant="outline">
                Urgência: {URGENCY_LABELS[requisition.urgency]}
              </Badge>
              {requisition.costCenter && (
                <Badge variant="secondary">
                  Centro de custo: {requisition.costCenter}
                </Badge>
              )}
            </div>
            <h1 className="text-3xl font-bold">{requisition.title}</h1>
            <p className="text-sm text-muted-foreground">
              Solicitante: {requisition.requesterName} · Criada em{" "}
              {dateTime(requisition.createdAt)}
            </p>
          </div>
          <Link
            href="/requisicoes"
            className={buttonVariants({ variant: "outline" })}
          >
            Todas as requisições
          </Link>
        </header>

        <section className={`${panel} space-y-3`}>
          <h2 className="text-lg font-semibold">Justificativa e entrega</h2>
          <p className="whitespace-pre-wrap text-sm">
            {requisition.justification}
          </p>
          {(requisition.deliveryCep ||
            requisition.deliveryCity ||
            requisition.deliveryState) && (
            <p className="text-sm text-muted-foreground">
              Entrega prevista:{" "}
              {[
                requisition.deliveryCity,
                requisition.deliveryState,
                requisition.deliveryCep
                  ? `CEP ${requisition.deliveryCep}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {requisition.decidedAt && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <p className="font-medium">
                Decisão registrada por{" "}
                {requisition.decidedByName ?? "Aprovador"} em{" "}
                {dateTime(requisition.decidedAt)}
              </p>
              {requisition.decisionReason && (
                <p className="mt-1 text-muted-foreground">
                  Motivo: {requisition.decisionReason}
                </p>
              )}
            </div>
          )}
        </section>

        <section className={`${panel} space-y-3`}>
          <h2 className="text-lg font-semibold">Itens ({items.length})</h2>
          <ul className="divide-y">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm"
              >
                <div className="space-y-1">
                  <p className="font-medium">
                    {item.description}{" "}
                    <span className="text-xs text-muted-foreground">
                      ({item.productId ? "Catálogo" : "Item livre"})
                    </span>
                  </p>
                  {item.specifications && (
                    <p className="text-muted-foreground">
                      Especificações: {item.specifications}
                    </p>
                  )}
                </div>
                <span className="font-mono font-medium">
                  {Number(item.quantity)} {item.unit}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <RequisitionActions
          requisitionId={requisition.id}
          convertedRfqId={requisition.convertedRfqId}
          convertedRfqStatus={requisition.convertedRfqStatus}
          capabilities={capabilities}
        />

        <section className={`${panel} space-y-3`}>
          <h2 className="text-lg font-semibold">Histórico</h2>
          <ol className="space-y-3 text-sm">
            {events.map((event) => (
              <li key={event.id} className="border-l-2 pl-3">
                <p className="font-medium">
                  {EVENT_LABELS[event.eventType] ?? event.eventType}
                </p>
                <p className="text-xs text-muted-foreground">
                  {event.actorName ?? "Sistema"} · {dateTime(event.createdAt)} ·
                  Estado: {STATUS_LABELS[event.toStatus]}
                </p>
                {event.reason && (
                  <p className="mt-1 text-muted-foreground">
                    Motivo: {event.reason}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
