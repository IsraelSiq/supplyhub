import Link from "next/link";
import { requireSession } from "@/modules/auth-orgs/http";
import { QuoteForm } from "@/modules/quotes/quote-form";
import { readInvitation } from "@/modules/quotes/service";
import { layout } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { NegotiationCenter } from "@/modules/rfq/negotiation-center";
import { supplierNegotiationPage } from "@/modules/rfq/negotiation";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Responder cotação · SupplyHub" };

export default async function Page({
  params,
}: {
  params: Promise<{ inviteId: string }>;
}) {
  let returnPath: string | undefined;
  try {
    const inviteId = requestId((await params).inviteId);
    returnPath = supplierNegotiationPage(inviteId);
    const identity = await requireSession();
    const invite = await readInvitation({ identity, inviteId });
    return (
      <div className={layout}>
        <Link href="/fornecedores/cotacoes" className="underline">
          Cotações recebidas
        </Link>
        <QuoteForm invite={invite} endpoint={`/api/quotes/${inviteId}`} />
        <NegotiationCenter rfqId={invite.rfqId} inviteId={inviteId} />
      </div>
    );
  } catch (error) {
    return pageError(error, false, returnPath);
  }
}
