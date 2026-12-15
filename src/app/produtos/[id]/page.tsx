import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { CatalogQuoteLink } from "@/components/catalog-quote-link";
import { RestrictedBadge } from "@/components/restricted-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { formatCents } from "@/lib/format";
import { currentViewer } from "@/modules/auth-orgs/viewer";
import { searchCatalog } from "@/modules/catalog";
import { DOCUMENT_TYPE_LABELS } from "@/modules/compliance/restriction";
import { canRequestQuote } from "@/modules/rfq/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Detalhes do produto · SupplyHub" };

const detailParams = z.object({
  uf: z.string().optional(),
  cidade: z.string().optional(),
  cep: z.string().optional(),
});

async function quoteBuyer() {
  try {
    const viewer = await currentViewer();
    return canRequestQuote(viewer) ? viewer : null;
  } catch (error) {
    unstable_rethrow(error);
    console.error("[produto:viewer]", error);
    return null;
  }
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();

  const { data: location } = detailParams.safeParse(await searchParams);
  const [
    {
      items: [product],
      appliedLocation,
    },
    buyer,
  ] = await Promise.all([
    searchCatalog(getDb(), {
      productId: id.data,
      state: location?.uf,
      city: location?.cidade,
      cep: location?.cep,
      onlyEligible: false,
      limit: 1,
    }),
    quoteBuyer(),
  ]);
  if (!product) notFound();

  const specs = [
    ["Unidade base", product.baseUnit],
    ["EAN", product.gtinEan],
    ["NCM", product.ncm],
    ["Também conhecido como", product.aliases.join(", ")],
    ...Object.entries(product.attributes),
  ].filter(([, value]) => value !== null && value !== "");
  const showProductQuote =
    buyer &&
    !product.eligibleOffers.some(
      (offer) => offer.supplierOrganizationId !== buyer.organizationId,
    );

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <Link
        href="/buscar"
        className="inline-flex items-center gap-2 text-sm text-primary hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Voltar à busca
      </Link>
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {product.segmentName} · {product.categoryName}
        </p>
        <h1 className="text-3xl font-bold tracking-tight">{product.name}</h1>
        {product.brand && (
          <p className="text-muted-foreground">{product.brand}</p>
        )}
        {product.restriction.restricted && (
          <div className="space-y-1">
            <RestrictedBadge requiredDocs={product.restriction.requiredDocs} />
            {product.restriction.requiredDocs.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Documentos exigidos:{" "}
                {product.restriction.requiredDocs
                  .map((doc) => DOCUMENT_TYPE_LABELS[doc])
                  .join(", ")}
              </p>
            )}
          </div>
        )}
      </header>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Descrição</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap">
            {product.description || "Descrição não cadastrada."}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Especificações</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            {specs.map(([label, value], index) => (
              <div key={index}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Ofertas de fornecedores</h2>
        {appliedLocation.conflictingState &&
          appliedLocation.state &&
          appliedLocation.cep && (
            <p
              role="status"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground"
            >
              O CEP {appliedLocation.cep} pertence à UF{" "}
              <strong>{appliedLocation.state}</strong> (não{" "}
              {appliedLocation.conflictingState}). Exibindo fornecedores que
              atendem {appliedLocation.state}.
            </p>
          )}
        {product.eligibleOffers.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nenhuma oferta ativa para esta busca.
          </p>
        )}
        {showProductQuote && (
          <CatalogQuoteLink productId={product.id} delivery={appliedLocation} />
        )}
        {product.eligibleOffers.length > 0 && (
          <ul className="grid gap-4 sm:grid-cols-2">
            {product.eligibleOffers.map((offer) => (
              <li key={offer.offerId}>
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle>
                      <h3>{offer.supplierName}</h3>
                    </CardTitle>
                    {(offer.supplierCity || offer.supplierState) && (
                      <p className="text-muted-foreground">
                        {[offer.supplierCity, offer.supplierState]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {offer.priceMode === "PUBLIC_PRICE" &&
                    offer.referencePriceCents !== null ? (
                      <p className="font-semibold text-primary">
                        {formatCents(offer.referencePriceCents)} por embalagem
                      </p>
                    ) : offer.tiers.length === 0 ? (
                      <Badge variant="outline">Sob cotação</Badge>
                    ) : null}
                    <p>
                      {offer.packLabel} · Pedido mínimo:{" "}
                      {offer.minOrderQuantity}
                    </p>
                    {offer.sku && (
                      <p className="text-muted-foreground">SKU: {offer.sku}</p>
                    )}
                    {offer.tiers.length > 0 && (
                      <ul className="text-muted-foreground">
                        {offer.tiers.map((tier) => (
                          <li key={tier.minQuantity}>
                            {tier.minQuantity}
                            {tier.maxQuantity === null
                              ? "+"
                              : `–${tier.maxQuantity}`}{" "}
                            embalagens: {formatCents(tier.unitPriceCents)} por
                            embalagem
                          </li>
                        ))}
                      </ul>
                    )}
                    {buyer &&
                      buyer.organizationId !== offer.supplierOrganizationId && (
                        <CatalogQuoteLink
                          productId={product.id}
                          supplier={offer}
                          delivery={appliedLocation}
                        />
                      )}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
