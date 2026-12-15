import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { getCompany } from "@/modules/auth-orgs/company";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";
import { BasketForm } from "@/modules/rfq/basket-form";
import { layout } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";
import { buyerBasket } from "@/modules/rfq/service";

export const metadata = { title: "Nova cotação · SupplyHub" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ rascunho?: string }>;
}) {
  try {
    const identity = await requireSession();
    const { company } = await getCompany(identity);
    if (!company.isBuyer)
      throw new AuthError(
        403,
        "Apenas empresas compradoras podem criar cotações.",
      );
    const { rascunho } = await searchParams;
    const draft = rascunho
      ? await buyerBasket(identity, requestId(rascunho))
      : undefined;
    if (draft && draft.rfq.status !== "DRAFT")
      throw new AuthError(409, "Esta cotação não é mais um rascunho.");
    const availableCategories = await getDb()
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .orderBy(asc(categories.name));
    return (
      <div className={layout}>
        <header>
          <h1 className="text-3xl font-bold">Nova cotação</h1>
          <p className="text-muted-foreground">
            {draft
              ? "Itens do pedido copiados. Revise a cesta antes de enviar a recotação."
              : "Monte a cesta e encontre fornecedores que atendem sua região."}
          </p>
        </header>
        <BasketForm
          categories={availableCategories}
          initial={{
            draftId: draft?.rfq.id,
            title: draft?.rfq.title ?? "",
            cep: draft?.rfq.deliveryCep ?? company.cep ?? "",
            state: draft?.rfq.deliveryState ?? company.state ?? "",
            city: draft?.rfq.deliveryCity ?? company.city ?? "",
            items:
              draft?.items.map(
                ({ productId, description, unit, quantity }) => ({
                  productId: productId ?? undefined,
                  description,
                  unit,
                  quantity: Number(quantity),
                }),
              ) ?? [],
          }}
        />
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
