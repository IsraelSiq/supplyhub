import { Badge } from "@/components/ui/badge";
import { dateTime, panel } from "./client";
import type { RfqInviteDelivery, RfqInviteEmailStatus } from "./notifications";

const DELIVERY_STATUS: Record<
  RfqInviteEmailStatus,
  {
    label: string;
    variant: "default" | "secondary" | "destructive" | "outline";
  }
> = {
  SENT: { label: "E-mail enviado", variant: "secondary" },
  PENDING: { label: "Na fila de envio", variant: "outline" },
  PROCESSING: { label: "Enviando", variant: "outline" },
  FAILED: { label: "Falha no envio", variant: "destructive" },
  NOT_CONFIGURED: { label: "Sem e-mail", variant: "destructive" },
};

export function RfqDeliveryStatus({
  deliveries,
}: {
  deliveries: RfqInviteDelivery[];
}) {
  if (!deliveries.length) return null;

  const failed = deliveries.filter(
    (delivery) =>
      delivery.emailStatus === "FAILED" ||
      delivery.emailStatus === "NOT_CONFIGURED",
  );

  return (
    <section
      aria-labelledby="status-envio-convites"
      className={`${panel} space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="status-envio-convites" className="text-lg font-semibold">
          Status de envio dos convites
        </h2>
        <span className="text-sm text-muted-foreground">
          {deliveries.length} fornecedor(es) convidado(s)
        </span>
      </div>

      {failed.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {failed.length === 1
            ? "1 convite por e-mail não pôde ser entregue. Avise o fornecedor por WhatsApp ou solicite reprocessamento."
            : `${failed.length} convites por e-mail não puderam ser entregues. Avise os fornecedores por WhatsApp ou solicite reprocessamento.`}
        </div>
      )}

      <ul className="divide-y text-sm">
        {deliveries.map((delivery) => {
          const badge = DELIVERY_STATUS[delivery.emailStatus];
          const retrying =
            delivery.emailStatus === "PENDING" && delivery.attempts > 0;
          return (
            <li
              key={delivery.inviteId}
              className="flex flex-wrap items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-medium">{delivery.supplierName}</p>
                {delivery.emailStatus === "SENT" && delivery.sentAt && (
                  <p className="text-xs text-muted-foreground">
                    Enviado em {dateTime(delivery.sentAt)}
                  </p>
                )}
                {retrying && (
                  <p className="text-xs text-muted-foreground">
                    Nova tentativa agendada ({delivery.attempts}/
                    {delivery.maxAttempts})
                    {delivery.lastError ? ` · ${delivery.lastError}` : ""}
                  </p>
                )}
                {(delivery.emailStatus === "FAILED" ||
                  delivery.emailStatus === "NOT_CONFIGURED") && (
                  <p className="text-xs text-destructive">
                    {delivery.lastError ||
                      "Não foi possível entregar o convite por e-mail."}
                    {delivery.emailStatus === "FAILED" &&
                      delivery.maxAttempts > 0 &&
                      ` (${delivery.attempts}/${delivery.maxAttempts} tentativas)`}
                    {delivery.failedAt && ` · ${dateTime(delivery.failedAt)}`}
                  </p>
                )}
              </div>
              <Badge variant={badge.variant}>
                {retrying ? "Reenviando" : badge.label}
              </Badge>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
