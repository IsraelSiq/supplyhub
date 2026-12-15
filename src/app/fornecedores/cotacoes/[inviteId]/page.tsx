import Link from "next/link";
import { requireSession } from "@/modules/auth-orgs/http";
import { QuoteForm } from "@/modules/quotes/quote-form";
import { readInvitation } from "@/modules/quotes/service";
import { layout } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Responder cotação · SupplyHub" };

export default async function Page({
  params,
}: {
  params: Promise<{ inviteId: string }>;
}) {
  try {
    const identity = await requireSession();
    const inviteId = requestId((await params).inviteId);
    const invite = await readInvitation({ identity, inviteId });
    return (
      <div className={layout}>
        <Link href="/fornecedores/cotacoes" className="underline">
          Cotações recebidas
        </Link>
        <QuoteForm invite={invite} endpoint={`/api/quotes/${inviteId}`} />
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
