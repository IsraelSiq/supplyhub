"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { readComparison } from "@/modules/orders/service";
import { errorText, money, panel, requestJson } from "@/modules/rfq/client";
import { priceLine, shipping } from "./comparison";
import { availability, freight, paymentLabel } from "./labels";

type Comparison = Awaited<ReturnType<typeof readComparison>>;

export function Comparator({
  data,
  today,
}: {
  data: Comparison;
  today: string;
}) {
  const [mode, setMode] = useState<"single" | "split">("single");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const { rfq, items, offers, plans } = data;
  const plan = plans[mode];

  async function close() {
    if (!plan) return;
    setPending(true);
    setError("");
    try {
      const expected = Object.fromEntries(
        plan.awards.flatMap((award) =>
          award.lines.map((line) => [line.rfqItemId, award.quoteId]),
        ),
      );
      await requestJson(`/api/rfqs/${rfq.id}/checkout`, "POST", {
        mode,
        expected,
      });
      router.push("/pedidos");
    } catch (error) {
      setError(errorText(error));
      setPending(false);
    }
  }

  return (
    <>
      {!offers.length && (
        <div className={panel}>
          <p>
            As propostas aparecerão aqui assim que os fornecedores responderem.
          </p>
          <ul className="mt-2 list-inside list-disc">
            {items.map((item) => (
              <li key={item.id}>
                {item.description} · {Number(item.quantity)} {item.unit}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!offers.length && (
        <>
          <div className="flex flex-wrap gap-2" aria-label="Modo de comparação">
            <Button
              aria-pressed={mode === "single"}
              variant={mode === "single" ? "default" : "outline"}
              onClick={() => {
                setMode("single");
                setConfirming(false);
              }}
            >
              Menor total em 1 fornecedor
            </Button>
            <Button
              aria-pressed={mode === "split"}
              variant={mode === "split" ? "default" : "outline"}
              onClick={() => {
                setMode("split");
                setConfirming(false);
              }}
            >
              Melhor combinação por item (split)
            </Button>
          </div>
          <div
            className="overflow-x-auto rounded-xl border"
            tabIndex={0}
            aria-label="Matriz de propostas"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Comparação de propostas por item e fornecedor
              </caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="p-3">
                    Item solicitado
                  </th>
                  {offers.map((offer) => (
                    <th
                      key={offer.id}
                      scope="col"
                      className="min-w-44 border-l p-3"
                    >
                      {offer.supplierName}
                      {offer.validUntil && offer.validUntil < today && (
                        <span className="block text-destructive">
                          Proposta expirada
                        </span>
                      )}
                      {offer.status === "ACCEPTED" && (
                        <span className="block">Selecionada no fechamento</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-t align-top">
                    <th scope="row" className="min-w-40 p-3">
                      {item.description}
                      <span className="block font-normal text-muted-foreground">
                        {Number(item.quantity)} {item.unit}
                      </span>
                    </th>
                    {offers.map((offer) => {
                      const line = offer.lines.find(
                        (row) => row.rfqItemId === item.id,
                      );
                      const priced = line && priceLine(item, line);
                      const selected = plan?.awards.some(
                        (award) =>
                          award.quoteId === offer.id &&
                          award.lines.some((row) => row.rfqItemId === item.id),
                      );
                      return (
                        <td
                          key={offer.id}
                          className={`border-l p-3 ${selected ? "bg-primary/10" : ""}`}
                        >
                          {priced && line ? (
                            <>
                              {selected && (
                                <p className="font-semibold">Selecionado</p>
                              )}
                              <p className="font-semibold">
                                {money(priced.normalizedUnitPriceCents, 6)} /{" "}
                                {item.unit}
                              </p>
                              {line.availability === "EQUIVALENT" && (
                                <p>
                                  {availability.EQUIVALENT}:{" "}
                                  {line.equivalentDescription} ·{" "}
                                  {line.equivalentBrand}
                                </p>
                              )}
                              <p>
                                {priced.packs} × {line.packUnit} (
                                {Number(line.packQuantity)} {item.unit} cada) ·{" "}
                                {money(priced.totalCents)}
                              </p>
                              {!!line.tiers.length && (
                                <details>
                                  <summary>Faixas por embalagem</summary>
                                  <ul>
                                    {line.tiers.map((tier) => (
                                      <li key={tier.id}>
                                        {tier.minQuantity}
                                        {tier.maxQuantity
                                          ? `–${tier.maxQuantity}`
                                          : "+"}{" "}
                                        · {money(tier.unitPriceCents)}
                                      </li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">
                              Indisponível
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="border-t align-top">
                  <th scope="row" className="p-3">
                    Condições
                  </th>
                  {offers.map((offer) => {
                    const award = plan?.awards.find(
                      (row) => row.quoteId === offer.id,
                    );
                    const subtotal =
                      award?.subtotalCents ??
                      items.reduce((sum, item) => {
                        const line = offer.lines.find(
                          (row) => row.rfqItemId === item.id,
                        );
                        return (
                          sum +
                          (line ? (priceLine(item, line)?.totalCents ?? 0) : 0)
                        );
                      }, 0);
                    const shippingForOffer = award ?? shipping(offer, subtotal);
                    return (
                      <td key={offer.id} className="space-y-1 border-l p-3">
                        {mode === "split" && plan && !award && (
                          <p className="text-muted-foreground">
                            Para todos os itens cotados
                          </p>
                        )}
                        <p>
                          Frete {freight[offer.freightType]}
                          {!shippingForOffer.freightUnknown &&
                            ` · ${money(shippingForOffer.freightCents)}`}
                        </p>
                        {offer.freeFreightAboveCents !== null && (
                          <p>
                            Grátis a partir de{" "}
                            {money(offer.freeFreightAboveCents)}
                          </p>
                        )}
                        <p
                          className={
                            subtotal < (offer.minOrderCents ?? 0)
                              ? "font-semibold text-destructive"
                              : ""
                          }
                        >
                          Mínimo: {money(offer.minOrderCents ?? 0)}
                          {subtotal < (offer.minOrderCents ?? 0) &&
                            " · não atingido"}
                        </p>
                        <p>Entrega: {offer.deliveryDays} dia(s)</p>
                        <p>
                          Válida até:{" "}
                          {offer.validUntil?.split("-").reverse().join("/")}
                        </p>
                        <ul className="list-inside list-disc">
                          {offer.terms.map((term) => (
                            <li key={term.id}>{paymentLabel(term)}</li>
                          ))}
                        </ul>
                        {offer.notes && (
                          <p className="whitespace-pre-wrap">{offer.notes}</p>
                        )}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
          {rfq.status === "CLOSED" ? (
            <p className={panel}>
              Cotação encerrada.{" "}
              <Link href="/pedidos" className="underline">
                Ver pedidos
              </Link>
              .
            </p>
          ) : (
            <section className={`${panel} space-y-3`}>
              {mode === "split" && !plans.splitExact && (
                <p role="status">
                  A busca atingiu o limite de combinações. A melhor combinação
                  global não pôde ser confirmada; você ainda pode fechar no modo
                  de um fornecedor, se disponível.
                </p>
              )}
              {!plan ? (
                <p>
                  Nenhuma combinação válida cobre todos os itens e atende aos
                  pedidos mínimos.
                </p>
              ) : (
                <>
                  <h2 className="text-xl font-semibold">
                    Total {plan.freightUnknown ? "parcial" : "da combinação"}:{" "}
                    {money(plan.totalCents)}
                  </h2>
                  {plan.freightUnknown && (
                    <p className="font-medium">
                      Não inclui o frete FOB, que será combinado diretamente com
                      o fornecedor.
                    </p>
                  )}
                  <ul className="space-y-2">
                    {plan.awards.map((award) => {
                      const offer = offers.find(
                        (row) => row.id === award.quoteId,
                      )!;
                      return (
                        <li key={award.quoteId}>
                          <strong>{offer.supplierName}</strong> · itens{" "}
                          {money(award.subtotalCents)} · frete{" "}
                          {award.freightUnknown
                            ? "a combinar"
                            : money(award.freightCents)}
                          <span className="block text-muted-foreground">
                            Pedido mínimo atendido (
                            {money(offer.minOrderCents ?? 0)})
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {rfq.status === "OPEN" &&
                    (mode === "single" || plans.splitExact) &&
                    (confirming ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p>
                          Gerar {plan.awards.length} pedido(s) e encerrar a
                          cotação?
                        </p>
                        <Button onClick={close} disabled={pending}>
                          {pending ? "Fechando…" : "Confirmar fechamento"}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => setConfirming(false)}
                          disabled={pending}
                        >
                          Voltar
                        </Button>
                      </div>
                    ) : (
                      <Button onClick={() => setConfirming(true)}>
                        Fechar cotação
                      </Button>
                    ))}
                </>
              )}
              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
