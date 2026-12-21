import Link from "next/link";
import { requireSession } from "@/modules/auth-orgs/http";
import { readComparison } from "@/modules/orders/service";
import { Comparator } from "@/modules/quotes/comparator";
import { businessDate } from "@/modules/quotes/input";
import { dateTime, layout } from "@/modules/rfq/client";
import { RfqDeliveryStatus } from "@/modules/rfq/delivery-status";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Comparar propostas · SupplyHub" };

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  try {
    const data = await readComparison(
      await requireSession(),
      requestId((await params).id),
    );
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
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
