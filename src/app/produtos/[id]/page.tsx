import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import {
  buildBuscarHref,
  buildProductDetailHref,
  parseBuscarSearchParams,
  type RawSearchParams,
} from "@/app/buscar/search-params";
import { CatalogQuoteLink } from "@/components/catalog-quote-link";
import { OfferAvailabilityBadge } from "@/components/offer-availability-badge";
import { ProductMediaGallery } from "@/components/product-media-gallery";
import { ProductPriceHistoryPanel } from "@/components/product-price-history-panel";
import { RestrictedBadge } from "@/components/restricted-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { formatCents } from "@/lib/format";
import { buildAuthHref } from "@/modules/auth-orgs/redirect";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { searchCatalog } from "@/modules/catalog";
import {
  listProductMediaForViewer,
  type ProductMediaRecord,
} from "@/modules/catalog/media";
import {
  getProductPriceHistory,
  type ProductPriceHistoryResponse,
} from "@/modules/price-history";
import { DOCUMENT_TYPE_LABELS } from "@/modules/compliance/restriction";
import { canRequestQuote } from "@/modules/rfq/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Detalhes do produto · SupplyHub" };

async function loadViewer(): Promise<Viewer | null> {
  try {
    return await currentViewer();
  } catch (error) {
    unstable_rethrow(error);
    console.error("[produto:viewer]", error);
    return null;
  }
}

async function loadProductMedia(
  productId: string,
  viewer: Viewer | null,
): Promise<ProductMediaRecord[]> {
  if (!viewer) return [];
  try {
    return await listProductMediaForViewer(getDb(), productId, viewer);
  } catch (error) {
    unstable_rethrow(error);
    console.error("[produto:media]", error);
    return [];
  }
}

async function loadProductPriceHistory(
  productId: string,
  viewer: Viewer | null,
): Promise<ProductPriceHistoryResponse | null> {
  if (!viewer) return null;
  try {
    return await getProductPriceHistory(getDb(), {
      productId,
      viewer,
      limit: 30,
    });
  } catch (error) {
    unstable_rethrow(error);
    console.error("[produto:price-history]", error);
    return null;
  }
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();

  const filters = parseBuscarSearchParams(await searchParams);
  const [
    {
      items: [product],
      appliedLocation,
    },
    viewer,
  ] = await Promise.all([
    searchCatalog(getDb(), {
      productId: id.data,
      state: filters.uf || undefined,
      city: filters.cidade || undefined,
      cep: filters.cep || undefined,
      onlyEligible: false,
      limit: 1,
    }),
    loadViewer(),
  ]);
  if (!product) notFound();

  const buyer = canRequestQuote(viewer) ? viewer : null;
  const backToSearchHref = buildBuscarHref(filters);
  const currentProductPath = buildProductDetailHref(product.id, filters);
  const [mediaItems, priceHistory] = await Promise.all([
    loadProductMedia(product.id, viewer),
    loadProductPriceHistory(product.id, viewer),
  ]);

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
        href={backToSearchHref}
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
      <ProductMediaGallery
        productName={product.name}
        authenticated={Boolean(viewer)}
        loginHref={buildAuthHref("/login", currentProductPath)}
        items={mediaItems.map((item) => ({
          id: item.id,
          productId: item.productId,
          scope: item.scope,
          mime: item.mime,
          mediaKind: item.mediaKind,
          sortOrder: item.sortOrder,
          altText: item.altText,
          provenance: item.provenance,
          license: item.license,
          reviewStatus: item.reviewStatus,
          contentUrl: item.contentUrl,
        }))}
      />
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
        {!viewer && (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="space-y-1">
                <p className="font-medium">Quer cotar este produto?</p>
                <p className="text-sm text-muted-foreground">
                  Entre ou cadastre sua empresa para solicitar cotação aos
                  fornecedores e voltar diretamente a este produto.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={buildAuthHref("/login", currentProductPath)}
                  className={buttonVariants({ size: "sm" })}
                >
                  Entrar para cotar
                </Link>
                <Link
                  href={buildAuthHref("/cadastro", currentProductPath)}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Cadastrar empresa
                </Link>
              </div>
            </CardContent>
          </Card>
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
                    <OfferAvailabilityBadge availability={offer.availability} />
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
      <ProductPriceHistoryPanel
        authenticated={Boolean(viewer)}
        loginHref={buildAuthHref("/login", currentProductPath)}
        baseUnit={product.baseUnit}
        summary={priceHistory?.summary ?? null}
        entries={priceHistory?.entries ?? []}
      />
    </div>
  );
}
