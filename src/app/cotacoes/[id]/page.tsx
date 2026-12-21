import Link from "next/link";
import { requireSession } from "@/modules/auth-orgs/http";
import { readComparison } from "@/modules/orders/service";
import { Comparator } from "@/modules/quotes/comparator";
import { businessDate } from "@/modules/quotes/input";
import { dateTime, layout } from "@/modules/rfq/client";
import { RfqDeliveryStatus } from "@/modules/rfq/delivery-status";
import { requestId } from "@/modules/rfq/http";
import { NegotiationCenter } from "@/modules/rfq/negotiation-center";
import {
  buyerNegotiationPage,
  listNegotiationSuppliers,
} from "@/modules/rfq/negotiation";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Comparar propostas · SupplyHub" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ negociacao?: string | string[] }>;
}) {
  let returnPath: string | undefined;
  try {
    const id = requestId((await params).id);
    const requested = (await searchParams).negociacao;
    returnPath = buyerNegotiationPage(
      id,
      typeof requested === "string" ? requested : undefined,
    );
    const identity = await requireSession();
    const data = await readComparison(identity, id);
    const suppliers = await listNegotiationSuppliers(identity, id);
    const initial =
      suppliers.find((supplier) => supplier.id === requested) ?? suppliers[0];
    return (
      <div className={layout}>
        <Link href="/cotacoes" className="underline">
          Minhas cotações
        </Link>
        <header>
          <h1 className="text-3xl font-bold">
            {data.rfq.title || "Comparar propostas"}
          </h1>
          <p className="text-muted-foreground">
            Entrega no CEP {data.rfq.deliveryCep}
            {data.rfq.deadlineAt &&
              ` · Prazo de resposta: ${dateTime(data.rfq.deadlineAt)}`}
          </p>
        </header>
        <RfqDeliveryStatus deliveries={data.deliveries} />
        <Comparator data={data} today={businessDate()} />
        {initial && (
          <NegotiationCenter
            key={initial.id}
            rfqId={id}
            inviteId={initial.id}
            suppliers={suppliers.map((supplier) => ({
              id: supplier.id,
              label: supplier.tradeName || supplier.name,
            }))}
          />
        )}
      </div>
    );
  } catch (error) {
    return pageError(error, false, returnPath);
  }
}
