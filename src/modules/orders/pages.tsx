import Link from "next/link";
import { z } from "zod";
import { requireSession } from "@/modules/auth-orgs/http";
import { freight, paymentLabel, payments } from "@/modules/quotes/labels";
import { dateTime, layout, money, panel } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";
import { OrderActions } from "./actions";
import { listOrderAttachments } from "./attachments";
import { OrderDetailPanel } from "./detail-panel";
import { readFiscalReconciliation } from "./fiscal";
import { FiscalReconciliationPanel } from "./fiscal-panel";
import { orderStatus } from "./labels";
import { readOrderReceipts } from "./receipts";
import { listOrderEvents, readOrders } from "./service";

type Side = "buyer" | "supplier";
const snapshotSchema = z.object({
  buyerName: z.string(),
  supplierName: z.string(),
  title: z.string().nullable(),
  deliveryCep: z.string(),
  deliveryCity: z.string().nullable(),
  deliveryState: z.string().nullable(),
  deliveryDays: z.number().nullable(),
  validUntil: z.string().nullable(),
  freightType: z.enum(["CIF", "FIXED", "FOB"]),
  freightUnknown: z.boolean(),
  minOrderCents: z.number().nullable(),
  freeFreightAboveCents: z.number().nullable(),
  notes: z.string().nullable(),
  paymentTerms: z.array(
    z.object({
      method: z.enum(Object.keys(payments) as (keyof typeof payments)[]),
      dueDays: z.array(z.number()),
      installments: z.number(),
      discountBps: z.number(),
      requiresCreditAnalysis: z.boolean(),
      notes: z.string().nullable(),
    }),
  ),
});

export async function OrdersPage({ side, id }: { side: Side; id?: string }) {
  try {
    const identity = await requireSession();
    const orderId = id ? requestId(id) : undefined;
    const orders = await readOrders(identity, side, orderId);
    const detailData = orderId
      ? await Promise.all([
          listOrderEvents(identity, side, orderId),
          listOrderAttachments(identity, side, orderId),
          readOrderReceipts(identity, side, orderId),
          readFiscalReconciliation({ identity, side, orderId }),
        ])
      : null;
    const root = side === "buyer" ? "/pedidos" : "/fornecedores/pedidos";
    const title = side === "buyer" ? "Meus pedidos" : "Pedidos recebidos";
    return (
      <div
        id={id ? "printable-order" : undefined}
        className={`${layout} print:max-w-none print:py-0`}
      >
        {id && (
          <style>{`@media print { body:has(#printable-order) > :is(header, footer) { display: none; } }`}</style>
        )}
        {id ? (
          <Link href={root} className="underline print:hidden">
            {title}
          </Link>
        ) : (
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-3xl font-bold">{title}</h1>
            <Link
              className="underline"
              href={side === "buyer" ? "/cotacoes" : "/fornecedores/cotacoes"}
            >
              Cotações
            </Link>
          </header>
        )}
        {!orders.length && <p>Nenhum pedido encontrado.</p>}
        {orders.map((order) => {
          const snapshot = snapshotSchema.safeParse(order.termsSnapshot).data;
          const ref = order.id.slice(0, 8).toUpperCase();
          return (
            <article
              id={order.id}
              key={order.id}
              className={`${panel} space-y-4 print:border-none print:p-0`}
            >
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2
                    className={
                      id ? "text-3xl font-bold" : "text-xl font-semibold"
                    }
                  >
                    Pedido {ref}
                  </h2>
                  <p>
                    {snapshot?.title}{" "}
                    {snapshot &&
                      `· ${side === "buyer" ? snapshot.supplierName : snapshot.buyerName}`}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {dateTime(order.createdAt)} · {orderStatus[order.status]}
                  </p>
                </div>
                {!id && (
                  <Link className="underline" href={`${root}/${order.id}`}>
                    Ver resumo
                  </Link>
                )}
              </header>
              {id && (
                <>
                  {snapshot && (
                    <div className="text-sm">
                      <p>
                        <strong>Comprador:</strong> {snapshot.buyerName} ·{" "}
                        <strong>Fornecedor:</strong> {snapshot.supplierName}
                      </p>
                      <p>
                        <strong>Entrega:</strong> CEP {snapshot.deliveryCep}{" "}
                        {[snapshot.deliveryCity, snapshot.deliveryState]
                          .filter(Boolean)
                          .join(" / ")}{" "}
                        · {snapshot.deliveryDays} dia(s)
                      </p>
                    </div>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted">
                        <tr>
                          {[
                            "Item",
                            "Embalagens",
                            "Preço/embalagem",
                            "Total",
                          ].map((label) => (
                            <th scope="col" className="p-2" key={label}>
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {order.items.map((item) => (
                          <tr key={item.id} className="border-t">
                            <td className="p-2">{item.descriptionSnapshot}</td>
                            <td className="p-2">
                              {Number(item.quantity)} × {item.packUnit} (
                              {item.baseUnit
                                ? `${Number(item.packQuantity)} ${item.baseUnit} por embalagem`
                                : `fator ${Number(item.packQuantity)}`}
                              )
                            </td>
                            <td className="p-2">
                              {money(item.unitPriceCents)}
                            </td>
                            <td className="p-2">{money(item.totalCents)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-1 text-sm">
                    <p>Subtotal: {money(order.subtotalCents)}</p>
                    <p>
                      Frete{snapshot ? ` ${freight[snapshot.freightType]}` : ""}
                      :{" "}
                      {snapshot?.freightUnknown
                        ? "a combinar (não incluído no total)"
                        : money(order.freightCents)}
                    </p>
                    {snapshot && (
                      <>
                        <p>
                          Pedido mínimo: {money(snapshot.minOrderCents ?? 0)}
                        </p>
                        {snapshot.freeFreightAboveCents !== null && (
                          <p>
                            Frete grátis a partir de{" "}
                            {money(snapshot.freeFreightAboveCents)}
                          </p>
                        )}
                        {snapshot.validUntil && (
                          <p>
                            Validade original da proposta:{" "}
                            {snapshot.validUntil.split("-").reverse().join("/")}
                          </p>
                        )}
                        <p className="font-semibold">
                          Pagamento acertado diretamente com o fornecedor
                        </p>
                        <ul className="list-inside list-disc">
                          {snapshot.paymentTerms.map((term, i) => (
                            <li key={i}>{paymentLabel(term)}</li>
                          ))}
                        </ul>
                        {snapshot.notes && (
                          <p className="whitespace-pre-wrap">
                            {snapshot.notes}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
              <p className="font-semibold">
                {snapshot?.freightUnknown ? "Total parcial" : "Total"}:{" "}
                {money(order.totalCents)}
              </p>
              <OrderActions
                id={order.id}
                side={side}
                status={order.status}
                detail={!!id}
              />
              {detailData && (
                <>
                  <OrderDetailPanel
                    orderId={order.id}
                    side={side}
                    status={order.status}
                    canResolveDivergence={detailData[2].canResolveDivergence}
                    events={detailData[0].map((ev) => ({
                      ...ev,
                      createdAt: ev.createdAt.toISOString(),
                    }))}
                    attachments={detailData[1].map((att) => ({
                      id: att.id,
                      kind: att.kind,
                      label: att.label,
                      mime: att.mime,
                      sizeBytes: att.sizeBytes,
                      scanStatus: att.scanStatus,
                      createdAt: att.createdAt.toISOString(),
                    }))}
                    itemsSummary={detailData[2].itemsSummary}
                    receipts={detailData[2].receipts.map((receipt) => ({
                      ...receipt,
                      receivedAt: receipt.receivedAt.toISOString(),
                    }))}
                    divergences={detailData[2].divergences.map((div) => ({
                      ...div,
                      createdAt: div.createdAt.toISOString(),
                    }))}
                  />
                  <FiscalReconciliationPanel
                    orderId={order.id}
                    side={side}
                    report={{
                      ...detailData[3],
                      decisions: detailData[3].decisions.map((decision) => ({
                        ...decision,
                        createdAt: decision.createdAt.toISOString(),
                      })),
                    }}
                    attachments={detailData[1]
                      .filter(
                        (attachment) =>
                          attachment.kind === "INVOICE" &&
                          attachment.scanStatus === "CLEAN" &&
                          attachment.retainUntil > new Date(),
                      )
                      .map(({ id, label }) => ({ id, label }))}
                  />
                </>
              )}
            </article>
          );
        })}
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
