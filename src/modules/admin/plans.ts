import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { organizations, quotes } from "@/db/schema";

export type Plan = {
  id: "BUYER_FREE" | "SUPPLIER_FREE" | "SUPPLIER_PRO";
  audience: "Comprador" | "Fornecedor";
  name: string;
  price: string;
  monthlyQuoteLimit: number | null;
  availability: string;
  features: string[];
};

export const SUPPLIER_FREE_MONTHLY_QUOTES = 10;

export const PLANS: readonly Plan[] = [
  {
    id: "BUYER_FREE",
    audience: "Comprador",
    name: "Comprador",
    price: "Grátis",
    monthlyQuoteLimit: null,
    availability: "Disponível",
    features: [
      "Busca e cotações ilimitadas",
      "Comparativo com split por fornecedor",
    ],
  },
  {
    id: "SUPPLIER_FREE",
    audience: "Fornecedor",
    name: "Fornecedor Gratuito",
    price: "Grátis",
    monthlyQuoteLimit: SUPPLIER_FREE_MONTHLY_QUOTES,
    availability: "Disponível",
    features: [
      `Até ${SUPPLIER_FREE_MONTHLY_QUOTES} respostas de cotação por mês`,
      "Catálogo manual e importação CSV",
    ],
  },
  {
    id: "SUPPLIER_PRO",
    audience: "Fornecedor",
    name: "Fornecedor Pro",
    price: "Assinatura por porte/região",
    monthlyQuoteLimit: null,
    availability: "Fase 3",
    features: [
      "Respostas ilimitadas e prioridade entre elegíveis",
      "Selo verificado e inteligência anônima de preço",
    ],
  },
];

export type SupplierUsage = {
  organizationId: string;
  name: string;
  quotesThisMonth: number;
  limit: number;
  usagePercent: number;
};

export function supplierUsage(
  name: string,
  organizationId: string,
  quotesThisMonth: number,
  limit = SUPPLIER_FREE_MONTHLY_QUOTES,
): SupplierUsage {
  return {
    organizationId,
    name,
    quotesThisMonth,
    limit,
    usagePercent: Math.min(100, Math.round((quotesThisMonth / limit) * 100)),
  };
}

export async function getPlanOverview(db: Database, now = new Date()) {
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const [counts] = await db
    .select({
      buyers: sql<number>`count(*) filter (where ${organizations.isBuyer})::int`,
      suppliers: sql<number>`count(*) filter (where ${organizations.isSupplier})::int`,
    })
    .from(organizations)
    .where(sql`${organizations.status} <> 'SUSPENDED'`);

  const quotesThisMonth = sql<number>`count(${quotes.id})::int`;
  const usageRows = await db
    .select({
      organizationId: organizations.id,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
      quotesThisMonth,
    })
    .from(organizations)
    .leftJoin(
      quotes,
      and(
        eq(quotes.supplierOrganizationId, organizations.id),
        isNotNull(quotes.submittedAt),
        gte(quotes.submittedAt, monthStart),
      ),
    )
    .where(
      and(
        eq(organizations.isSupplier, true),
        sql`${organizations.status} <> 'SUSPENDED'`,
      ),
    )
    .groupBy(organizations.id)
    .orderBy(sql`${quotesThisMonth} desc`, organizations.legalName)
    .limit(10);

  const subscribers: Record<Plan["id"], number> = {
    BUYER_FREE: counts?.buyers ?? 0,
    SUPPLIER_FREE: counts?.suppliers ?? 0,
    SUPPLIER_PRO: 0,
  };

  return {
    monthStart,
    plans: PLANS.map((plan) => ({
      ...plan,
      organizations: subscribers[plan.id],
    })),
    usage: usageRows.map((row) =>
      supplierUsage(
        row.tradeName || row.legalName,
        row.organizationId,
        row.quotesThisMonth,
      ),
    ),
  };
}
