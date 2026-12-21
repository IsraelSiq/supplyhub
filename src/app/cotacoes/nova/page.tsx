import { asc } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { categories } from "@/db/schema";
import { getCompany } from "@/modules/auth-orgs/company";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";
import { getViewer } from "@/modules/auth-orgs/viewer";
import { searchCatalog } from "@/modules/catalog";
import {
  normalizeCep,
  normalizeState,
  resolveBuyerLocation,
  stateFromCep,
} from "@/modules/catalog/coverage";
import { canRequestQuote } from "@/modules/rfq/access";
import { BasketForm } from "@/modules/rfq/basket-form";
import { layout } from "@/modules/rfq/client";
import { requestId } from "@/modules/rfq/http";
import { pageError } from "@/modules/rfq/page";
import { buyerBasket } from "@/modules/rfq/service";

export const metadata = { title: "Nova cotação · SupplyHub" };

const deliveryParams = z.object({
  cep: z.string().optional().catch(undefined),
  uf: z.string().optional().catch(undefined),
  cidade: z.string().trim().max(100).optional().catch(undefined),
});

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    rascunho?: string;
    produto?: string | string[];
    fornecedor?: string | string[];
    cep?: string | string[];
    uf?: string | string[];
    cidade?: string | string[];
  }>;
}) {
  try {
    const identity = await requireSession();
    const { company } = await getCompany(identity);
    if (!company.isBuyer)
      throw new AuthError(
        403,
        "Apenas empresas compradoras podem criar cotações.",
      );
    const params = await searchParams;
    const { rascunho, produto, fornecedor } = params;
    const draft = rascunho
      ? await buyerBasket(identity, requestId(rascunho))
      : undefined;
    if (draft && draft.rfq.status !== "DRAFT")
      throw new AuthError(409, "Esta cotação não é mais um rascunho.");
    const db = getDb();
    let catalogProduct;
    let preferredSupplier;
    let delivery = {
      cep: draft?.rfq.deliveryCep ?? company.cep ?? "",
      state: draft?.rfq.deliveryState ?? company.state ?? "",
      city: draft?.rfq.deliveryCity ?? company.city ?? "",
    };
    if (!draft && produto !== undefined) {
      const viewer = await getViewer(identity);
      if (!canRequestQuote(viewer))
        throw new AuthError(
          403,
          "Seu perfil não tem permissão para criar cotações.",
        );
      const productId = z.uuid().safeParse(produto);
      if (!productId.success)
        throw new AuthError(404, "Produto não encontrado.");
      const { items } = await searchCatalog(db, {
        productId: productId.data,
        limit: 1,
      });
      catalogProduct = items[0];
      if (!catalogProduct) throw new AuthError(404, "Produto não encontrado.");
      const { cep, uf, cidade } = deliveryParams.parse(params);
      const location = resolveBuyerLocation({ cep, state: uf, city: cidade });
      const cepState = stateFromCep(location.cep);
      const cityMatchesState = !cepState || location.state === cepState;
      const isCompanyDestination =
        cepState &&
        location.cep === normalizeCep(company.cep) &&
        cepState === normalizeState(company.state);
      if (location.cep || location.state || location.city) {
        delivery = {
          cep: location.cep ?? "",
          state: cepState ?? location.state ?? "",
          city:
            (cityMatchesState ? location.city : null) ??
            (isCompanyDestination ? company.city : null) ??
            "",
        };
      }
      const supplier = catalogProduct.eligibleOffers.find(
        (offer) =>
          offer.supplierOrganizationId === fornecedor &&
          offer.supplierOrganizationId !== viewer.organizationId,
      );
      if (supplier) {
        preferredSupplier = {
          id: supplier.supplierOrganizationId,
          name: supplier.supplierName,
        };
      }
    }
    const availableCategories = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .orderBy(asc(categories.name));
    return (
      <div className={layout}>
        <header>
          <h1 className="text-3xl font-bold">Nova cotação</h1>
          <p className="text-muted-foreground">
            {draft
              ? "Rascunho carregado. Revise os itens e a entrega antes de enviar a cotação."
              : "Monte a cesta e encontre fornecedores que atendem sua região."}
          </p>
        </header>
        <BasketForm
          key={JSON.stringify([
            draft?.rfq.id,
            catalogProduct?.id,
            preferredSupplier?.id,
            delivery,
          ])}
          categories={availableCategories}
          initial={{
            draftId: draft?.rfq.id,
            title:
              draft?.rfq.title ??
              (catalogProduct
                ? `Cotação: ${catalogProduct.name}`.slice(0, 120)
                : ""),
            ...delivery,
            notes: draft?.rfq.notes ?? undefined,
            items:
              draft?.items.map(
                ({ productId, description, notes, unit, quantity }) => ({
                  productId: productId ?? undefined,
                  description,
                  notes: notes ?? undefined,
                  unit,
                  quantity: Number(quantity),
                }),
              ) ??
              (catalogProduct
                ? [
                    {
                      productId: catalogProduct.id,
                      description: catalogProduct.name,
                      unit: catalogProduct.baseUnit,
                      quantity: 1,
                    },
                  ]
                : []),
            preferredSupplier,
          }}
        />
      </div>
    );
  } catch (error) {
    return pageError(error);
  }
}
