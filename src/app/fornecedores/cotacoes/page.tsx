import Link from "next/link";
import { requireSession } from "@/modules/auth-orgs/http";
import { dateTime, layout, panel } from "@/modules/rfq/client";
import { pageError } from "@/modules/rfq/page";
import { listSupplierInvites } from "@/modules/rfq/service";

const status = {
  PENDING: "Aguardando resposta",
  VIEWED: "Visualizada",
  RESPONDED: "Proposta enviada",
  DECLINED: "Recusada",
  EXPIRED: "Expirada",
  REVOKED: "Encerrada",
};

export const metadata = { title: "Cotações recebidas · SupplyHub" };

export default async function Page() {
  try {
    const invites = await listSupplierInvites(await requireSession());
    const now = new Date();
    return (
      <div className={layout}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold">Cotações recebidas</h1>
          <Link className="underline" href="/fornecedores/pedidos">
            Pedidos recebidos
          </Link>
        </header>
        {!invites.length && <p>Nenhuma cotação recebida ainda.</p>}
        <ul className="space-y-3">
          {invites.map((invite) => (
            <li className={panel} key={invite.id}>
              <Link
                className="font-semibold underline"
                href={`/fornecedores/cotacoes/${invite.id}`}
              >
                {invite.title || "Cotação sem título"}
              </Link>
              <p className="text-sm text-muted-foreground">
                {invite.buyerName} ·{" "}
                {invite.status === "RESPONDED"
                  ? status.RESPONDED
                  : invite.rfqStatus !== "OPEN"
                    ? "Encerrada"
                    : invite.deadlineAt && invite.deadlineAt <= now
                      ? "Prazo encerrado"
                      : status[invite.status]}
                {invite.deadlineAt && ` · até ${dateTime(invite.deadlineAt)}`}
              </p>
            </li>
          ))}
        </ul>
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
