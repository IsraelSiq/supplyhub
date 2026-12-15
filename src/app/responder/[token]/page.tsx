import { headers } from "next/headers";
import Link from "next/link";
import { QuoteForm } from "@/modules/quotes/quote-form";
import { readInvitation } from "@/modules/quotes/service";
import { layout } from "@/modules/rfq/client";
import { magicIp } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Responder cotação · SupplyHub",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  try {
    const { token } = await params;
    const invite = await readInvitation({
      token,
      ip: magicIp(await headers()),
    });
    return (
      <div className={layout}>
        <Link href="/fornecedores/cotacoes" className="underline">
          Área do fornecedor · Cotações recebidas
        </Link>
        <QuoteForm invite={invite} endpoint="/api/magic" magicToken={token} />
      </div>
    );
  } catch (error) {
    return pageError(error, true);
  }
}
