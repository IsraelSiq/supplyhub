import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDb } from "@/db";
import {
  getOperationalSnapshot,
  getPlanOverview,
  type OperationalSnapshot,
} from "@/modules/admin";
import { adminGuard } from "./guard";
import { OutboxRequeueButton } from "./outbox-requeue-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monitor operacional · Admin · SupplyHub" };

function formatLag(lagMs: number | null) {
  if (lagMs === null) return "—";
  if (lagMs < 1_000) return `${lagMs} ms`;
  const seconds = Math.round(lagMs / 1_000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.round(minutes / 60)}h`;
}

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

const RFQ_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  OPEN: "Abertas",
  CLOSED: "Fechadas",
  CANCELLED: "Canceladas",
  EXPIRED: "Expiradas",
};
const QUOTE_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  SUBMITTED: "Enviadas",
  WITHDRAWN: "Retiradas",
  ACCEPTED: "Aceitas",
  REJECTED: "Recusadas",
};
const ORDER_LABELS: Record<string, string> = {
  PENDING_CONFIRMATION: "Aguardando confirmação",
  CONFIRMED: "Confirmados",
  INVOICED: "Faturados",
  SHIPPED: "Enviados",
  DELIVERED: "Entregues",
  CANCELLED: "Cancelados",
};

function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function StatusList({
  counts,
  labels,
}: {
  counts: Record<string, number | undefined>;
  labels: Record<string, string>;
}) {
  return (
    <ul className="space-y-1 text-sm">
      {Object.entries(labels).map(([key, label]) => (
        <li key={key} className="flex justify-between gap-4">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-medium tabular-nums">{counts[key] ?? 0}</span>
        </li>
      ))}
    </ul>
  );
}

function OperationalMonitor({ snapshot }: { snapshot: OperationalSnapshot }) {
  const { organizations, catalog, outbox } = snapshot;
  return (
    <section aria-labelledby="monitor" className="space-y-4">
      <h2 id="monitor" className="text-xl font-semibold">
        Monitor operacional
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="Empresas"
          value={organizations.total}
          hint={`${organizations.buyers} compradoras · ${organizations.suppliers} fornecedoras`}
        />
        <Metric
          label="Aguardando moderação"
          value={organizations.pending}
          hint={`${organizations.suspended} suspensas`}
        />
        <Metric label="Usuários" value={snapshot.users} />
        <Metric
          label="Ofertas ativas"
          value={catalog.activeOffers}
          hint={`${catalog.products} produtos · ${catalog.categories} categorias · ${catalog.segments} segmentos`}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle>Cotações (RFQs)</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusList counts={snapshot.rfqs} labels={RFQ_LABELS} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Propostas</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusList counts={snapshot.quotes} labels={QUOTE_LABELS} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Pedidos</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusList counts={snapshot.orders} labels={ORDER_LABELS} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Fila de notificações</CardTitle>
            <CardDescription>
              {outbox.oldestPendingAt
                ? `Atraso máximo: ${formatLag(outbox.oldestPendingLagMs)} · desde ${dateTime.format(outbox.oldestPendingAt)}`
                : "Nenhuma notificação pendente"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <StatusList
              counts={{
                PENDING: outbox.pending,
                PROCESSING: outbox.processing,
                SENT: outbox.sent,
                FAILED: outbox.failed,
                RETRIES: outbox.totalRetries,
              }}
              labels={{
                PENDING: "Pendentes",
                PROCESSING: "Processando",
                SENT: "Enviadas",
                FAILED: "Fila de falhas",
                RETRIES: "Retentativas",
              }}
            />
          </CardContent>
        </Card>
      </div>
      {outbox.byJobType.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Métricas por tipo de job</CardTitle>
            <CardDescription>
              Atraso, sucesso, falha terminal e retentativas por fila.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 pr-4">Job</th>
                    <th className="py-2 pr-4">Pendentes</th>
                    <th className="py-2 pr-4">Enviados</th>
                    <th className="py-2 pr-4">Falhas</th>
                    <th className="py-2 pr-4">Retentativas</th>
                    <th className="py-2 pr-4">Atraso</th>
                    <th className="py-2">Duração média</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {outbox.byJobType.map((item) => (
                    <tr key={item.type}>
                      <td className="py-2 pr-4 font-medium">{item.type}</td>
                      <td className="py-2 pr-4 tabular-nums">{item.pending}</td>
                      <td className="py-2 pr-4 tabular-nums">{item.sent}</td>
                      <td className="py-2 pr-4 tabular-nums">{item.failed}</td>
                      <td className="py-2 pr-4 tabular-nums">{item.retries}</td>
                      <td className="py-2 pr-4 tabular-nums">
                        {formatLag(item.oldestPendingLagMs)}
                      </td>
                      <td className="py-2 tabular-nums">
                        {item.avgDurationMs !== null
                          ? `${item.avgDurationMs} ms`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Fila de falhas (dead-letter)</CardTitle>
            <CardDescription>
              Jobs que esgotaram retentativas podem ser reprocessados.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {snapshot.failedEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma falha registrada.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {snapshot.failedEvents.map((event) => (
                  <li
                    key={event.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-medium">{event.type}</p>
                      <p className="text-muted-foreground">
                        {event.attempts}/{event.maxAttempts} tentativas ·{" "}
                        {dateTime.format(
                          event.deadLetteredAt ?? event.createdAt,
                        )}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        correlation: {event.correlationId}
                      </p>
                      {event.lastError && (
                        <p className="truncate text-destructive">
                          {event.lastError}
                        </p>
                      )}
                    </div>
                    <OutboxRequeueButton jobId={event.id} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Auditoria recente</CardTitle>
          </CardHeader>
          <CardContent>
            {snapshot.recentAudit.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma ação registrada.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {snapshot.recentAudit.map((entry) => (
                  <li key={entry.id} className="flex justify-between gap-4">
                    <span>
                      <span className="font-medium">{entry.action}</span>
                      {entry.organizationName && ` · ${entry.organizationName}`}
                      {entry.actorName && (
                        <span className="text-muted-foreground">
                          {" "}
                          por {entry.actorName}
                        </span>
                      )}
                    </span>
                    <span className="whitespace-nowrap text-muted-foreground">
                      {dateTime.format(entry.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

export default async function AdminPage() {
  const guard = await adminGuard();
  if ("denied" in guard) return guard.denied;

  let snapshot: OperationalSnapshot | null = null;
  let plans: Awaited<ReturnType<typeof getPlanOverview>> | null = null;
  try {
    const db = getDb();
    [snapshot, plans] = await Promise.all([
      getOperationalSnapshot(db),
      getPlanOverview(db),
    ]);
  } catch (error) {
    console.error("[admin]", error);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight">
            Painel da plataforma
          </h1>
          <p className="text-sm text-muted-foreground">
            Saúde da operação, filas e planos dos fornecedores.
          </p>
        </div>
        {snapshot && snapshot.organizations.pending > 0 && (
          <Link
            href="/admin/empresas?status=PENDING"
            className={buttonVariants({ size: "sm" })}
          >
            Moderar {snapshot.organizations.pending}{" "}
            {snapshot.organizations.pending === 1 ? "empresa" : "empresas"}
          </Link>
        )}
      </div>

      {!snapshot || !plans ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          Não foi possível carregar os indicadores. Tente novamente em
          instantes.
        </div>
      ) : (
        <>
          <OperationalMonitor snapshot={snapshot} />
          <section aria-labelledby="planos" className="space-y-4">
            <h2 id="planos" className="text-xl font-semibold">
              Planos
            </h2>
            <div className="grid gap-4 md:grid-cols-3">
              {plans.plans.map((plan) => (
                <Card key={plan.id}>
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle>{plan.name}</CardTitle>
                      <Badge
                        variant={
                          plan.availability === "Disponível"
                            ? "secondary"
                            : "outline"
                        }
                      >
                        {plan.availability}
                      </Badge>
                    </div>
                    <CardDescription>
                      {plan.audience} · {plan.price}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <p className="text-2xl font-semibold tabular-nums">
                      {plan.organizations}
                      <span className="ml-1 text-sm font-normal text-muted-foreground">
                        {plan.organizations === 1 ? "empresa" : "empresas"}
                      </span>
                    </p>
                    <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                      {plan.features.map((feature) => (
                        <li key={feature}>{feature}</li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ))}
            </div>
            <Card>
              <CardHeader>
                <CardTitle>Uso do plano gratuito neste mês</CardTitle>
                <CardDescription>
                  Respostas de cotação enviadas desde{" "}
                  {plans.monthStart.toLocaleDateString("pt-BR", {
                    timeZone: "UTC",
                  })}
                  .
                </CardDescription>
              </CardHeader>
              <CardContent>
                {plans.usage.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nenhum fornecedor ativo.
                  </p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {plans.usage.map((usage) => (
                      <li key={usage.organizationId} className="space-y-1">
                        <div className="flex justify-between gap-4">
                          <span>{usage.name}</span>
                          <span className="tabular-nums">
                            {usage.quotesThisMonth}/{usage.limit}
                          </span>
                        </div>
                        <div
                          className="h-1.5 overflow-hidden rounded-full bg-muted"
                          role="progressbar"
                          aria-label={`Uso de ${usage.name}`}
                          aria-valuenow={usage.usagePercent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <svg
                            className={
                              usage.usagePercent >= 80
                                ? "block h-full w-full text-destructive"
                                : "block h-full w-full text-primary"
                            }
                            width="100%"
                            height="100%"
                            aria-hidden="true"
                          >
                            <rect
                              width={`${usage.usagePercent}%`}
                              height="100%"
                              fill="currentColor"
                            />
                          </svg>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
