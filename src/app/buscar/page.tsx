import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { MapPin, Search, SlidersHorizontal, Store, Tag } from "lucide-react";
import { CatalogQuoteLink } from "@/components/catalog-quote-link";
import { OfferAvailabilityBadge } from "@/components/offer-availability-badge";
import { RestrictedBadge } from "@/components/restricted-badge";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getDb } from "@/db";
import { formatCents } from "@/lib/format";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import {
  BRAZILIAN_STATES,
  buildCategoryTree,
  searchCatalog,
  type CatalogSearchResult,
} from "@/modules/catalog";
import { canManageSupplierCatalog } from "@/modules/catalog/access";
import { canRequestQuote } from "@/modules/rfq/access";
import {
  buildBuscarHref,
  buildProductDetailHref,
  parseBuscarSearchParams,
  type RawSearchParams,
} from "./search-params";

export const dynamic = "force-dynamic";
export const metadata = { title: "Buscar produtos · SupplyHub" };

const PAGE_SIZE = 50;

function formatNormalizedUnitPrice(
  normalizedCents: number,
  baseUnit: string,
): string {
  const reais = normalizedCents / 100;
  const formatted = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: reais < 0.1 ? 4 : 2,
    maximumFractionDigits: reais < 0.1 ? 4 : 2,
  }).format(reais);
  return `${formatted}/${baseUnit.toLowerCase()}`;
}

function flattenTreeOptions<
  T extends {
    id: string;
    slug: string;
    name: string;
    depth: number;
    children: T[];
  },
>(nodes: T[]): Array<{ id: string; slug: string; label: string }> {
  const out: Array<{ id: string; slug: string; label: string }> = [];
  const walk = (list: T[]) => {
    for (const node of list) {
      const prefix = node.depth > 0 ? `${"— ".repeat(node.depth)}` : "";
      out.push({
        id: node.id,
        slug: node.slug,
        label: `${prefix}${node.name}`,
      });
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

async function loadViewer(): Promise<Viewer | null> {
  try {
    return await currentViewer();
  } catch (error) {
    unstable_rethrow(error);
    console.error("[buscar:viewer]", error);
    return null;
  }
}

export default async function BuscarPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const filters = parseBuscarSearchParams(params);
  const {
    q,
    segmento,
    categoria,
    ean,
    uf,
    cidade,
    cep,
    restricted,
    precoMin,
    precoMax,
    minPriceCents,
    maxPriceCents,
    includeOnQuote,
    page,
    attributes,
  } = filters;

  const hasPriceFilter =
    minPriceCents !== undefined || maxPriceCents !== undefined;
  const hasInvalidPriceRange =
    minPriceCents !== undefined &&
    maxPriceCents !== undefined &&
    minPriceCents > maxPriceCents;
  const offset = (page - 1) * PAGE_SIZE;

  let result: CatalogSearchResult | null = null;
  let dbError: string | null = null;

  const [searchOutcome, viewer] = await Promise.all([
    (async () => {
      try {
        const data = await searchCatalog(getDb(), {
          q: q || undefined,
          segmentSlug: segmento || undefined,
          categorySlug: categoria || undefined,
          ean: ean || undefined,
          state: uf || undefined,
          city: cidade || undefined,
          cep: cep || undefined,
          restricted,
          attributes,
          minPriceCents,
          maxPriceCents,
          includeOnQuote: hasPriceFilter ? includeOnQuote : undefined,
          limit: PAGE_SIZE,
          offset,
        });
        return { data, error: null as unknown };
      } catch (error) {
        return { data: null, error };
      }
    })(),
    loadViewer(),
  ]);

  if (searchOutcome.error) {
    console.error("[buscar]", searchOutcome.error);
    dbError =
      "Não foi possível carregar os resultados. Tente novamente em instantes.";
  } else {
    result = searchOutcome.data;
  }

  const quoteBuyer = canRequestQuote(viewer) ? viewer : null;
  const showSupplierCatalogShortcut = canManageSupplierCatalog(viewer);
  const showAdminCategoriesShortcut = Boolean(viewer?.isPlatformAdmin);

  const categoryTree = result
    ? buildCategoryTree(result.facets.categories)
    : [];
  const categoryOptions = flattenTreeOptions(categoryTree);
  const activeSchemaEntries = result
    ? Object.entries(result.facets.activeCategorySchema)
    : [];

  const buildSegmentHref = (nextSegment?: string) =>
    buildBuscarHref(filters, {
      segmento: nextSegment ?? "",
      categoria: "",
      attributes: {},
      page: 1,
    });

  const totalPages = result
    ? Math.max(1, Math.ceil(result.total / PAGE_SIZE))
    : 1;

  const formKey = JSON.stringify({
    q,
    segmento,
    categoria,
    ean,
    uf,
    cidade,
    cep,
    restricted,
    precoMin,
    precoMax,
    includeOnQuote,
    attributes,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight">Buscar produtos</h1>
          <p className="text-sm text-muted-foreground">
            Encontre produtos por nome, marca ou código de barras e filtre pela
            região de entrega.
          </p>
        </div>
        {(showSupplierCatalogShortcut || showAdminCategoriesShortcut) && (
          <div className="flex flex-wrap gap-2">
            {showSupplierCatalogShortcut && (
              <Link
                href="/fornecedores/catalogo"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Catálogo do fornecedor
              </Link>
            )}
            {showAdminCategoriesShortcut && (
              <Link
                href="/admin/categorias"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
              >
                Gerenciar categorias
              </Link>
            )}
          </div>
        )}
      </div>

      <form
        key={formKey}
        method="GET"
        action="/buscar"
        className="space-y-4 rounded-xl border bg-card p-4"
      >
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label
              htmlFor="buscar-q"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Produto, marca, apelido ou EAN
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
              <Input
                id="buscar-q"
                name="q"
                defaultValue={q}
                placeholder="Ex.: vermífugo ou papel A4"
                className="h-9 pl-8"
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="buscar-ean"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              GTIN / EAN exato
            </label>
            <Input
              id="buscar-ean"
              name="ean"
              defaultValue={ean}
              placeholder="Ex.: 7891234567895"
              className="h-9"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="buscar-uf"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              UF de entrega
            </label>
            <select
              id="buscar-uf"
              name="uf"
              defaultValue={uf}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">Todas as UFs</option>
              {BRAZILIAN_STATES.map((state) => (
                <option key={state} value={state}>
                  {state}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="buscar-cep"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              CEP de entrega
            </label>
            <Input
              id="buscar-cep"
              name="cep"
              defaultValue={cep}
              placeholder="90450-000"
              className="h-9"
            />
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label
              htmlFor="buscar-categoria"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Categoria
            </label>
            <select
              id="buscar-categoria"
              name="categoria"
              defaultValue={categoria}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">Todas as categorias</option>
              {categoryOptions.map((cat) => (
                <option key={cat.id} value={cat.slug}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="buscar-restricao"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Venda restrita
            </label>
            <select
              id="buscar-restricao"
              name="restricao"
              defaultValue={restricted}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="all">Todos os itens</option>
              <option value="unrestricted">Apenas venda livre</option>
              <option value="restricted">Apenas venda restrita</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="buscar-preco-min"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Preço mín. (R$)
            </label>
            <Input
              id="buscar-preco-min"
              name="precoMin"
              type="text"
              inputMode="decimal"
              defaultValue={precoMin}
              placeholder="0,00"
              className="h-9"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="buscar-preco-max"
              className="mb-1 block text-xs font-medium text-muted-foreground"
            >
              Preço máx. (R$)
            </label>
            <Input
              id="buscar-preco-max"
              name="precoMax"
              type="text"
              inputMode="decimal"
              defaultValue={precoMax}
              placeholder="500,00"
              className="h-9"
            />
          </div>

          {segmento && <input type="hidden" name="segmento" value={segmento} />}
          {cidade && <input type="hidden" name="cidade" value={cidade} />}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label
            htmlFor="buscar-incluir-sob-cotacao"
            className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
          >
            <input
              id="buscar-incluir-sob-cotacao"
              name="incluirSobCotacao"
              type="checkbox"
              value="1"
              defaultChecked={includeOnQuote}
              className="size-4 rounded border-input accent-primary"
            />
            <span>
              Incluir ofertas sob cotação ao filtrar por preço (por padrão,
              ofertas sob cotação ficam ocultas na faixa de preço)
            </span>
          </label>

          <div className="flex items-center gap-2">
            <button type="submit" className={buttonVariants() + " h-9 px-4"}>
              Aplicar filtros
            </button>
            <Link
              href="/buscar"
              className={buttonVariants({ variant: "outline" }) + " h-9 px-3"}
            >
              Limpar
            </Link>
          </div>
        </div>

        {activeSchemaEntries.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <SlidersHorizontal className="size-3.5" />
              Filtros técnicos da categoria selecionada
            </div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
              {activeSchemaEntries.map(([key, field]) => {
                const currentVal = attributes[key] ?? "";
                const inputName = `attr.${key}`;
                return (
                  <div key={key}>
                    <label
                      htmlFor={`attr-${key}`}
                      className="mb-1 block text-xs font-medium text-muted-foreground"
                    >
                      {field.label}
                      {field.unit ? ` (${field.unit})` : ""}
                    </label>
                    {field.type === "select" && field.options ? (
                      <select
                        id={`attr-${key}`}
                        name={inputName}
                        defaultValue={currentVal}
                        className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <option value="">Qualquer</option>
                        {field.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : field.type === "boolean" ? (
                      <select
                        id={`attr-${key}`}
                        name={inputName}
                        defaultValue={currentVal}
                        className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <option value="">Qualquer</option>
                        <option value="true">Sim</option>
                        <option value="false">Não</option>
                      </select>
                    ) : (
                      <Input
                        id={`attr-${key}`}
                        name={inputName}
                        type={field.type === "number" ? "number" : "text"}
                        defaultValue={currentVal}
                        placeholder={`Filtrar por ${field.label.toLowerCase()}`}
                        className="h-9"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {result && (
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={buildSegmentHref(undefined)}
            className={buttonVariants({
              variant: segmento ? "outline" : "secondary",
              size: "sm",
            })}
          >
            Todos os segmentos
          </Link>
          {result.facets.segments.map((segment) => (
            <Link
              key={segment.slug}
              href={buildSegmentHref(segment.slug)}
              className={buttonVariants({
                variant: segmento === segment.slug ? "secondary" : "outline",
                size: "sm",
              })}
            >
              {segment.name}
            </Link>
          ))}
        </div>
      )}

      {dbError ? (
        <Card role="alert">
          <CardHeader>
            <CardTitle>Busca temporariamente indisponível</CardTitle>
            <CardDescription>{dbError}</CardDescription>
          </CardHeader>
        </Card>
      ) : result ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              <strong className="text-foreground">{result.total}</strong>{" "}
              produto(s) encontrado(s)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {hasPriceFilter && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                  <Tag className="size-3.5" />
                  Preço:
                  {minPriceCents !== undefined
                    ? ` a partir de ${formatCents(minPriceCents)}`
                    : ""}
                  {maxPriceCents !== undefined
                    ? ` até ${formatCents(maxPriceCents)}`
                    : ""}
                  {includeOnQuote
                    ? " · incluindo sob cotação"
                    : " · ocultando sob cotação"}
                </span>
              )}
              {(result.appliedLocation.state || result.appliedLocation.cep) && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                  <MapPin className="size-3.5" />
                  Cobertura aplicada:
                  {result.appliedLocation.state
                    ? ` UF ${result.appliedLocation.state}`
                    : ""}
                  {result.appliedLocation.cep
                    ? ` · CEP ${result.appliedLocation.cep}`
                    : ""}
                </span>
              )}
            </div>
          </div>

          {hasInvalidPriceRange && (
            <p
              role="status"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground"
            >
              O preço mínimo ({formatCents(minPriceCents)}) é maior que o preço
              máximo ({formatCents(maxPriceCents)}). Ajuste a faixa para ver
              ofertas com preço público.
            </p>
          )}

          {result.appliedLocation.conflictingState &&
            result.appliedLocation.state &&
            result.appliedLocation.cep && (
              <p
                role="status"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-foreground"
              >
                O CEP {result.appliedLocation.cep} pertence à UF{" "}
                <strong>{result.appliedLocation.state}</strong> (não{" "}
                {result.appliedLocation.conflictingState}). Exibindo
                fornecedores que atendem {result.appliedLocation.state}.
              </p>
            )}

          {result.items.length === 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Nenhum produto encontrado</CardTitle>
                <CardDescription>
                  Tente ajustar o termo buscado, remover filtros de atributos ou
                  ampliar a UF/CEP de entrega.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Link
                  href="/buscar"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Limpar busca e filtros
                </Link>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {result.items.map((product) => (
                <Card
                  key={product.id}
                  className="relative flex flex-col hover:ring-primary/50 focus-within:ring-primary"
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base leading-snug">
                          <Link
                            href={buildProductDetailHref(product.id, filters)}
                            prefetch={false}
                            className="after:absolute after:inset-0 after:content-[''] hover:underline"
                          >
                            {product.name}
                          </Link>
                        </CardTitle>
                        <CardDescription className="mt-0.5">
                          {product.brand ? `${product.brand} · ` : ""}
                          {product.categoryName}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary">{product.segmentName}</Badge>
                      <Badge variant="outline">
                        Unidade base: {product.baseUnit}
                      </Badge>
                      {product.gtinEan && (
                        <Badge variant="outline">EAN: {product.gtinEan}</Badge>
                      )}
                      {product.restriction.restricted && (
                        <RestrictedBadge
                          requiredDocs={product.restriction.requiredDocs}
                        />
                      )}
                    </div>
                  </CardHeader>

                  <CardContent className="flex flex-1 flex-col justify-between gap-3 pt-0">
                    {Object.keys(product.attributes).length > 0 && (
                      <dl className="grid grid-cols-2 gap-x-2 gap-y-1 rounded-lg bg-muted/50 p-2.5 text-xs">
                        {Object.entries(product.attributes).map(([k, v]) => (
                          <div key={k} className="truncate">
                            <dt className="inline text-muted-foreground">
                              {k}:{" "}
                            </dt>
                            <dd className="inline font-medium">{String(v)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    <div className="space-y-2 border-t pt-2.5">
                      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Store className="size-3.5" />
                          {product.eligibleSupplierCount} fornecedor(es)
                          elegível(is)
                        </span>
                      </div>

                      {product.eligibleOffers.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Nenhum fornecedor ativo cadastrado para esta região.
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {product.eligibleOffers.map((offer) => (
                            <li
                              key={offer.offerId}
                              className="rounded-md border px-2.5 py-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-foreground">
                                  {offer.supplierName}
                                  {offer.supplierState
                                    ? ` (${offer.supplierState})`
                                    : ""}
                                </span>
                                {offer.priceMode === "PUBLIC_PRICE" &&
                                offer.referencePriceCents !== null ? (
                                  <span className="font-semibold text-primary">
                                    {formatCents(offer.referencePriceCents)}
                                  </span>
                                ) : (
                                  <Badge variant="outline">Sob cotação</Badge>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
                                <span>{offer.packLabel}</span>
                                {offer.normalizedUnitPriceCents !== null && (
                                  <span>
                                    {formatNormalizedUnitPrice(
                                      offer.normalizedUnitPriceCents,
                                      product.baseUnit,
                                    )}
                                  </span>
                                )}
                              </div>
                              {offer.tiers.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
                                  {offer.tiers.map((tier) => (
                                    <span
                                      key={tier.minQuantity}
                                      className="rounded bg-secondary px-1.5 py-0.5"
                                    >
                                      {tier.minQuantity}
                                      {tier.maxQuantity
                                        ? `–${tier.maxQuantity}`
                                        : "+"}
                                      : {formatCents(tier.unitPriceCents)}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="mt-1.5">
                                <OfferAvailabilityBadge
                                  availability={offer.availability}
                                  compact
                                />
                              </div>
                              {quoteBuyer &&
                                quoteBuyer.organizationId !==
                                  offer.supplierOrganizationId && (
                                  <CatalogQuoteLink
                                    productId={product.id}
                                    supplier={offer}
                                    delivery={result.appliedLocation}
                                    className="relative z-10 mt-2"
                                  />
                                )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {quoteBuyer &&
                        !product.eligibleOffers.some(
                          (offer) =>
                            offer.supplierOrganizationId !==
                            quoteBuyer.organizationId,
                        ) && (
                          <CatalogQuoteLink
                            productId={product.id}
                            delivery={result.appliedLocation}
                            className="relative z-10"
                          />
                        )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <nav
              aria-label="Paginação dos resultados"
              className="flex items-center justify-between border-t pt-4 text-sm"
            >
              <span className="text-muted-foreground">
                Página {page} de {totalPages}
              </span>
              <div className="flex items-center gap-2">
                {page > 1 && (
                  <Link
                    href={buildBuscarHref(filters, { page: page - 1 })}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Anterior
                  </Link>
                )}
                {page < totalPages && (
                  <Link
                    href={buildBuscarHref(filters, { page: page + 1 })}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    Próxima
                  </Link>
                )}
              </div>
            </nav>
          )}
        </>
      ) : null}
    </div>
  );
}
