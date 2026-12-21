import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  organizations,
  supplierCoverageAreas,
  supplierOffers,
} from "@/db/schema";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import {
  buildCoverageAreaMatchSql,
  resolveBuyerLocation,
} from "@/modules/catalog/coverage";
import { OFFER_AVAILABILITY_STALE_DAYS } from "@/modules/catalog/availability";
import { productTextSearch } from "@/modules/catalog/search";
import { companyName, workflowActor } from "./access";
import type { BasketInput } from "./input";

export function supplierCap() {
  const value = Number(process.env.RFQ_MAX_SUPPLIERS ?? 15);
  if (!Number.isInteger(value) || value < 1 || value > 50)
    throw new Error("RFQ_MAX_SUPPLIERS deve ser um inteiro de 1 a 50.");
  return value;
}

export async function resolveBasket(tx: Transaction, basket: BasketInput) {
  const ids = basket.items.flatMap((item) =>
    item.productId ? [item.productId] : [],
  );
  const products = ids.length
    ? await tx
        .select({
          id: canonicalProducts.id,
          name: canonicalProducts.name,
          categoryId: canonicalProducts.categoryId,
          unit: canonicalProducts.baseUnit,
        })
        .from(canonicalProducts)
        .where(inArray(canonicalProducts.id, ids))
    : [];
  const byId = new Map(products.map((row) => [row.id, row]));
  return basket.items.map((item, position) => {
    const product = item.productId ? byId.get(item.productId) : undefined;
    if (item.productId && !product)
      throw new AuthError(400, "Produto do catálogo inválido.");
    if (product && item.unit && item.unit !== product.unit)
      throw new AuthError(
        400,
        `A unidade de ${product.name} mudou (${item.unit} → ${product.unit}). Remova e adicione o produto novamente para revisar a quantidade.`,
      );
    return {
      productId: product?.id,
      categoryId: product?.categoryId ?? item.categoryId,
      description: product?.name ?? item.description!,
      notes: item.notes || null,
      unit: product?.unit ?? item.unit ?? "UN",
      quantity: String(item.quantity),
      position,
    };
  });
}

export async function matchSuppliers(
  tx: Transaction,
  buyerId: string,
  basket: BasketInput,
) {
  const items = await resolveBasket(tx, basket);
  const location = resolveBuyerLocation(basket);
  const coverage = buildCoverageAreaMatchSql(location);
  const supplier = organizations;
  const covers = (condition = sql`true`) =>
    sql<boolean>`exists (select 1 from ${supplierCoverageAreas} sca where sca.organization_id = ${supplier.id} and ${coverage ?? sql`false`} and ${condition})`;
  const product = canonicalProducts;
  const clauses = items.map((item) =>
    item.categoryId
      ? sql`exists (select 1 from ${supplierOffers} join ${product} on ${product.id} = ${supplierOffers.productId}
      where ${supplierOffers.supplierOrganizationId} = ${supplier.id} and ${supplierOffers.isActive}
      and ${product.categoryId} = ${item.categoryId})`
      : sql`true`,
  );
  const exact = items.map((item) =>
    item.productId
      ? sql`exists (select 1 from ${supplierOffers} where
        ${supplierOffers.supplierOrganizationId} = ${supplier.id} and ${supplierOffers.isActive}
        and ${supplierOffers.productId} = ${item.productId})`
      : sql`false`,
  );
  // Stale availability (> OFFER_AVAILABILITY_STALE_DAYS) or UNKNOWN is never
  // treated as available or guaranteed during RFQ matching.
  const freshAvailable = items.map((item) =>
    item.productId
      ? sql`exists (select 1 from ${supplierOffers} where
        ${supplierOffers.supplierOrganizationId} = ${supplier.id}
        and ${supplierOffers.isActive}
        and ${supplierOffers.productId} = ${item.productId}
        and ${supplierOffers.availabilityStatus} in ('AVAILABLE', 'LIMITED')
        and ${supplierOffers.availabilityUpdatedAt} is not null
        and ${supplierOffers.availabilityUpdatedAt} >= now() - make_interval(days => ${OFFER_AVAILABILITY_STALE_DAYS}))`
      : sql`false`,
  );
  const score = (branches: ReturnType<typeof sql>[]) =>
    sql<number>`(${sql.join(
      branches.map((branch) => sql`(${branch})::integer`),
      sql` + `,
    )})`.mapWith(Number);
  const rows = await tx
    .select({
      id: supplier.id,
      legalName: supplier.legalName,
      tradeName: supplier.tradeName,
      email: supplier.email,
      phone: supplier.whatsapp,
      matched: score(clauses),
      exact: score(exact),
      freshAvailable: score(freshAvailable),
      needsCity: location.city
        ? sql<boolean>`false`
        : sql<boolean>`not ${covers(sql`sca.type <> 'CITY'`)}`,
    })
    .from(supplier)
    .where(
      and(
        ne(supplier.id, buyerId),
        eq(supplier.isSupplier, true),
        ne(supplier.status, "SUSPENDED"),
        or(...clauses),
        covers(),
      ),
    )
    .orderBy(
      desc(score(exact)),
      desc(score(clauses)),
      desc(score(freshAvailable)),
      asc(supplier.id),
    );
  if (rows.some((row) => row.needsCity))
    throw new AuthError(
      400,
      "Informe a cidade de entrega para verificar a cobertura dos fornecedores.",
    );
  return { items, location, suppliers: rows };
}

export async function previewSuppliers(
  identity: TenantIdentity,
  basket: BasketInput,
) {
  return getDb().transaction(async (tx) => {
    await workflowActor(tx, identity, "buyer");
    const { suppliers } = await matchSuppliers(
      tx,
      identity.organizationId,
      basket,
    );
    return {
      maxSuppliers: supplierCap(),
      suppliers: suppliers.map((row) => ({
        id: row.id,
        name: companyName(row),
        matched: row.matched,
        exact: row.exact,
        freshAvailable: row.freshAvailable,
        availabilityGuaranteed: false as const,
      })),
    };
  });
}

export function searchBasketProducts(query: string) {
  const { match, relevance } = productTextSearch(query);
  return getDb()
    .select({
      id: canonicalProducts.id,
      name: canonicalProducts.name,
      unit: canonicalProducts.baseUnit,
      category: categories.name,
    })
    .from(canonicalProducts)
    .innerJoin(categories, eq(categories.id, canonicalProducts.categoryId))
    .where(match)
    .orderBy(
      desc(relevance),
      asc(canonicalProducts.name),
      asc(canonicalProducts.id),
    )
    .limit(15);
}
