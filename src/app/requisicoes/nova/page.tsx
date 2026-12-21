import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { getCompany } from "@/modules/auth-orgs/company";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";
import { getViewer } from "@/modules/auth-orgs/viewer";
import { canCreateRequisition, getRequisition } from "@/modules/requisitions";
import { RequisitionForm } from "@/modules/requisitions/requisition-form";
import { layout } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";

export const metadata = { title: "Nova requisição · SupplyHub" };

export default async function NovaRequisicaoPage({
  searchParams,
}: {
  searchParams: Promise<{ editar?: string }>;
}) {
  try {
    const identity = await requireSession();
    const viewer = await getViewer(identity);
    if (!canCreateRequisition(viewer)) {
      throw new AuthError(
        403,
        "Seu perfil não tem permissão para criar ou editar requisições de compra.",
      );
    }

    const { company } = await getCompany(identity);
    const params = await searchParams;
    const editing = params.editar
      ? await getRequisition(identity, requestId(params.editar))
      : undefined;

    if (editing && !editing.capabilities.canEdit) {
      throw new AuthError(
        409,
        "Esta requisição não pode mais ser editada neste estado.",
      );
    }

    return (
      <div className={layout}>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">
              {editing
                ? "Editar requisição de compra"
                : "Nova requisição de compra"}
            </h1>
            <p className="text-muted-foreground">
              Preencha justificativa, centro de custo opcional, urgência e os
              itens de catálogo ou livres.
            </p>
          </div>
          <Link
            href={
              editing
                ? `/requisicoes/${editing.requisition.id}`
                : "/requisicoes"
            }
            className={buttonVariants({ variant: "outline" })}
          >
            Voltar
          </Link>
        </header>

        <RequisitionForm
          mode={editing ? "edit" : "create"}
          requisitionId={editing?.requisition.id}
          initial={{
            title: editing?.requisition.title ?? "",
            justification: editing?.requisition.justification ?? "",
            costCenter: editing?.requisition.costCenter ?? "",
            urgency: editing?.requisition.urgency ?? "NORMAL",
            deliveryCep: editing?.requisition.deliveryCep ?? company.cep ?? "",
            deliveryState:
              editing?.requisition.deliveryState ?? company.state ?? "",
            deliveryCity:
              editing?.requisition.deliveryCity ?? company.city ?? "",
            items:
              editing?.items.map((item) => ({
                productId: item.productId ?? undefined,
                description: item.description,
                specifications: item.specifications ?? "",
                quantity: String(Number(item.quantity)),
                unit: item.unit,
              })) ?? [],
          }}
        />
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
