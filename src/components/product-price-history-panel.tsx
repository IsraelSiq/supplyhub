import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/format";
import { BASE_UNIT_LABELS, type BaseUnit } from "@/modules/catalog/units";
import type {
  PriceHistoryEntry,
  PriceHistorySummary,
  PriceSnapshotSource,
} from "@/modules/price-history/types";

function formatNormalizedCents(cents: number, baseUnit: BaseUnit): string {
  const brl = cents / 100;
  return `${brl.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })} / ${baseUnit}`;
}

function formatDateBr(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });
}

function formatFreight(entry: PriceHistoryEntry): string {
  if (!entry.freightType) return "Não incluso";
  if (entry.freightType === "CIF") {
    return entry.freightCents && entry.freightCents > 0
      ? `CIF (${formatCents(entry.freightCents)})`
      : "CIF incluso";
  }
  if (entry.freightType === "FIXED") {
    return entry.freightCents !== null
      ? `Fixo (${formatCents(entry.freightCents)})`
      : "Fixo (a confirmar)";
  }
  return "FOB (a combinar)";
}

function sourceBadgeVariant(
  source: PriceSnapshotSource,
): "default" | "secondary" | "outline" {
  switch (source) {
    case "PURCHASED_ORDER":
      return "default";
    case "OWN_QUOTE":
      return "secondary";
    case "PUBLIC_OFFER":
      return "outline";
  }
}

export function ProductPriceHistoryPanel({
  authenticated,
  loginHref,
  baseUnit,
  summary,
  entries,
}: {
  authenticated: boolean;
  loginHref: string;
  baseUnit: BaseUnit;
  summary: PriceHistorySummary | null;
  entries: PriceHistoryEntry[];
}) {
  if (!authenticated) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Histórico de preços</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="font-medium">
              Consulte tendências de preços públicos e da sua empresa
            </p>
            <p className="text-sm text-muted-foreground">
              Entre para acompanhar snapshots normalizados por{" "}
              {BASE_UNIT_LABELS[baseUnit]} ({baseUnit}), cotações próprias e
              pedidos comprados.
            </p>
          </div>
          <Link
            href={loginHref}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Entrar para ver histórico
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Histórico de preços</h2>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Unidade normalizada: <strong>{baseUnit}</strong> (
          {BASE_UNIT_LABELS[baseUnit]}). Inclui apenas ofertas públicas e
          cotações/pedidos da sua organização.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {!summary || entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ainda não há snapshots de preço registrados para este produto.
          </p>
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">
                  Último preço público
                </dt>
                <dd className="mt-1 font-semibold">
                  {summary.bySource.PUBLIC_OFFER
                    .latestNormalizedUnitPriceCents !== null
                    ? formatNormalizedCents(
                        summary.bySource.PUBLIC_OFFER
                          .latestNormalizedUnitPriceCents,
                        baseUnit,
                      )
                    : "—"}
                </dd>
              </div>
              <div className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">
                  Última cotação própria
                </dt>
                <dd className="mt-1 font-semibold">
                  {summary.bySource.OWN_QUOTE.latestNormalizedUnitPriceCents !==
                  null
                    ? formatNormalizedCents(
                        summary.bySource.OWN_QUOTE
                          .latestNormalizedUnitPriceCents,
                        baseUnit,
                      )
                    : "—"}
                </dd>
              </div>
              <div className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">
                  Último preço comprado
                </dt>
                <dd className="mt-1 font-semibold">
                  {summary.bySource.PURCHASED_ORDER
                    .latestNormalizedUnitPriceCents !== null
                    ? formatNormalizedCents(
                        summary.bySource.PURCHASED_ORDER
                          .latestNormalizedUnitPriceCents,
                        baseUnit,
                      )
                    : "—"}
                </dd>
              </div>
              <div className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">
                  Tendência (ativos)
                </dt>
                <dd className="mt-1 font-semibold">
                  {summary.trendPercent !== null
                    ? `${summary.trendPercent > 0 ? "+" : ""}${summary.trendPercent.toLocaleString("pt-BR")}%`
                    : "—"}
                </dd>
              </div>
            </dl>

            {summary.unavailableComponentLabels.length > 0 && (
              <p
                role="note"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
              >
                Componentes não disponíveis para comparação completa:{" "}
                <strong>
                  {summary.unavailableComponentLabels.join(" · ")}
                </strong>
                .
              </p>
            )}

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">
                  Snapshots históricos de preço normalizados por {baseUnit}
                </caption>
                <thead className="bg-muted/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Observado em</th>
                    <th className="px-3 py-2 font-medium">Fonte</th>
                    <th className="px-3 py-2 font-medium">
                      Preço normalizado ({baseUnit})
                    </th>
                    <th className="px-3 py-2 font-medium">Embalagem e qtd.</th>
                    <th className="px-3 py-2 font-medium">Frete</th>
                    <th className="px-3 py-2 font-medium">Validade</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className={entry.isExpired ? "opacity-65" : undefined}
                    >
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatDateBr(entry.observedAt)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={sourceBadgeVariant(entry.source)}>
                            {entry.sourceLabel}
                          </Badge>
                          {entry.isExpired && (
                            <Badge variant="destructive">Expirado</Badge>
                          )}
                        </div>
                        {entry.supplierName && (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {entry.supplierName}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 font-medium whitespace-nowrap">
                        {formatNormalizedCents(
                          entry.normalizedUnitPriceCents,
                          entry.baseUnit,
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div>
                          {formatCents(entry.unitPriceCents)} ·{" "}
                          {entry.packLabel}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Qtd.: {entry.quantity}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatFreight(entry)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {entry.validUntil
                          ? formatDateBr(entry.validUntil)
                          : entry.source === "PURCHASED_ORDER"
                            ? "Pedido fechado"
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
