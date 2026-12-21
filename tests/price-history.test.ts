import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { GET as getPriceHistoryRoute } from "@/app/api/products/[id]/price-history/route";
import { getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  organizations,
  productPriceSnapshots,
  rfqInvites,
  rfqItems,
  rfqs,
  segments,
} from "@/db/schema";
import {
  createOffer,
  importOffersFromCsv,
  updateOffer,
} from "@/modules/catalog";
import { anonymizeOrganizationInTx } from "@/modules/lgpd/anonymize";
import { buildOrganizationExportPayload } from "@/modules/lgpd/export";
import { checkout } from "@/modules/orders/service";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  getProductPriceHistory,
  purgeExpiredPriceSnapshots,
} from "@/modules/price-history";
import { businessDate } from "@/modules/quotes/input";
import { submitQuote } from "@/modules/quotes/service";
import {
  createTestDatabase,
  managementUrl,
  params,
  registerCompany,
  request,
} from "./support/postgres";

let activeCookie: string | undefined;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "supplyhub_session" && activeCookie
        ? { value: activeCookie }
        : undefined,
  }),
}));

describe.skipIf(!managementUrl)("Product price history snapshots & RLS", () => {
  let drop: (() => Promise<void>) | undefined;
  let supplier: Awaited<ReturnType<typeof registerCompany>>;
  let buyerA: Awaited<ReturnType<typeof registerCompany>>;
  let buyerB: Awaited<ReturnType<typeof registerCompany>>;
  let suspendedBuyer: Awaited<ReturnType<typeof registerCompany>>;
  let productId: string;
  let categorySlug: string;

  beforeAll(async () => {
    drop = await createTestDatabase("supplyhub_price_history");
    supplier = await registerCompany(9101, "SUPPLIER");
    buyerA = await registerCompany(9102, "BUYER");
    buyerB = await registerCompany(9103, "BUYER");
    suspendedBuyer = await registerCompany(9104, "BUYER");

    const db = getDb();
    await db
      .update(organizations)
      .set({ status: "ACTIVE" })
      .where(
        sql`${organizations.id} IN (${supplier.organizationId}, ${buyerA.organizationId}, ${buyerB.organizationId})`,
      );
    await db
      .update(organizations)
      .set({ status: "SUSPENDED" })
      .where(eq(organizations.id, suspendedBuyer.organizationId));

    const segId = randomUUID();
    const catId = randomUUID();
    productId = randomUUID();
    categorySlug = "insumos-clinicos-ph";
    await db.insert(segments).values({
      id: segId,
      slug: "saude-ph",
      name: "Saúde",
    });
    await db.insert(categories).values({
      id: catId,
      segmentId: segId,
      slug: categorySlug,
      name: "Insumos Clínicos",
    });
    await db.insert(canonicalProducts).values({
      id: productId,
      categoryId: catId,
      name: "Luva nitrílica procedimento",
      brand: "SafeHand",
      baseUnit: "UN",
    });
  });

  afterAll(async () => {
    await drop?.();
  });

  beforeEach(async () => {
    activeCookie = undefined;
    await resetRateLimitsForTests();
  });

  it("records PUBLIC_OFFER snapshots on createOffer, updateOffer, and CSV import", async () => {
    const db = getDb();
    const offer = await createOffer(db, {
      supplierOrganizationId: supplier.organizationId,
      productId,
      sku: "PH-LUVA-100",
      priceMode: "PUBLIC_PRICE",
      referencePriceCents: 5200,
      packUnit: "CX",
      packQuantity: 100,
      minOrderQuantity: 2,
      isActive: true,
      tiers: [{ minQuantity: 10, maxQuantity: null, unitPriceCents: 4800 }],
    });

    await updateOffer(db, offer.id, {
      referencePriceCents: 5000,
    });

    const csv = [
      "sku,product_name,brand,category_slug,base_unit,pack_unit,pack_quantity,price_mode,reference_price,min_order_quantity",
      `PH-LUVA-200,Luva nitrílica procedimento,SafeHand,${categorySlug},UN,CX,200,PUBLIC_PRICE,94.00,1`,
    ].join("\n");
    const report = await importOffersFromCsv(db, {
      supplierOrganizationId: supplier.organizationId,
      csv,
      dryRun: false,
    });
    expect(report.importedRows).toBe(1);

    const history = await getProductPriceHistory(db, {
      productId,
      viewer: {
        organizationId: buyerA.organizationId,
        userId: buyerA.userId,
      },
      source: "PUBLIC_OFFER",
    });

    expect(history.entries.length).toBeGreaterThanOrEqual(4);
    expect(history.entries.every((e) => e.source === "PUBLIC_OFFER")).toBe(
      true,
    );
    expect(history.entries.every((e) => e.visibility === "PUBLIC")).toBe(true);
    expect(history.entries.every((e) => e.baseUnit === "UN")).toBe(true);
    expect(
      history.entries.every(
        (e) =>
          e.unavailableComponents.includes("taxes") &&
          e.unavailableComponents.includes("freight"),
      ),
    ).toBe(true);
    // 9400 cents / 200 UN = 47 cents/UN
    expect(history.entries.some((e) => e.normalizedUnitPriceCents === 47)).toBe(
      true,
    );
    expect(history.summary.unavailableComponentLabels).toContain(
      "Impostos não informados",
    );
  });

  it("records TENANT_PRIVATE OWN_QUOTE and PURCHASED_ORDER snapshots and isolates cross-tenant RFQs", async () => {
    const db = getDb();
    const rfqId = randomUUID();
    const rfqItemId = randomUUID();
    const inviteId = randomUUID();
    const futureDate = businessDate(new Date(Date.now() + 5 * 86_400_000));

    await db.insert(rfqs).values({
      id: rfqId,
      buyerOrganizationId: buyerA.organizationId,
      createdByUserId: buyerA.userId,
      title: "RFQ confidencial Comprador A",
      status: "OPEN",
      deliveryCep: "01001000",
      deadlineAt: new Date(Date.now() + 2 * 86_400_000),
    });
    await db.insert(rfqItems).values({
      id: rfqItemId,
      rfqId,
      productId,
      description: "Luva nitrílica procedimento",
      quantity: "500",
      unit: "UN",
      position: 0,
    });
    await db.insert(rfqInvites).values({
      id: inviteId,
      rfqId,
      supplierOrganizationId: supplier.organizationId,
      status: "PENDING",
    });

    const quote = await submitQuote(
      {
        identity: {
          organizationId: supplier.organizationId,
          userId: supplier.userId,
        },
        inviteId,
      },
      {
        freightType: "CIF",
        freightCents: 0,
        minOrderCents: 0,
        deliveryDays: 3,
        validUntil: futureDate,
        notes: "Proposta exclusiva A",
        paymentTerms: [
          {
            method: "PIX",
            dueDays: [],
            installments: 1,
            discountBps: 0,
            requiresCreditAnalysis: false,
          },
        ],
        items: [
          {
            rfqItemId,
            availability: "AVAILABLE",
            packUnit: "CX",
            packQuantity: 100,
            unitPriceCents: 3500, // 35 cents/UN — much lower than public offers!
            tiers: [],
          },
        ],
      },
    );

    await checkout(
      { organizationId: buyerA.organizationId, userId: buyerA.userId },
      rfqId,
      "single",
      { [rfqItemId]: quote.id },
    );

    // Buyer A sees PUBLIC_OFFER + its OWN_QUOTE + its PURCHASED_ORDER
    const historyA = await getProductPriceHistory(db, {
      productId,
      viewer: {
        organizationId: buyerA.organizationId,
        userId: buyerA.userId,
      },
    });
    expect(historyA.summary.bySource.OWN_QUOTE.count).toBe(1);
    expect(historyA.summary.bySource.PURCHASED_ORDER.count).toBe(1);
    expect(
      historyA.summary.bySource.OWN_QUOTE.latestNormalizedUnitPriceCents,
    ).toBe(35);
    expect(
      historyA.summary.bySource.PURCHASED_ORDER.latestNormalizedUnitPriceCents,
    ).toBe(35);
    expect(historyA.summary.minActiveNormalizedUnitPriceCents).toBe(35);

    // Buyer B MUST NOT see or infer Buyer A's confidential quote or purchased price!
    activeCookie = buyerB.token;
    const responseB = await getPriceHistoryRoute(
      request("GET", `/api/products/${productId}/price-history`),
      params(productId),
    );
    expect(responseB.status).toBe(200);
    const bodyB = await responseB.json();
    expect(bodyB.summary.bySource.OWN_QUOTE.count).toBe(0);
    expect(bodyB.summary.bySource.PURCHASED_ORDER.count).toBe(0);
    expect(
      bodyB.entries.some(
        (e: { source: string; normalizedUnitPriceCents: number }) =>
          e.source !== "PUBLIC_OFFER" || e.normalizedUnitPriceCents === 35,
      ),
    ).toBe(false);
    // Aggregate min must NOT leak Buyer A's 35 cents/UN!
    expect(
      bodyB.summary.minActiveNormalizedUnitPriceCents,
    ).toBeGreaterThanOrEqual(47);
  });

  it("distinguishes expired snapshots and respects includeExpired=false", async () => {
    const db = getDb();
    const expiredId = randomUUID();
    await db.insert(productPriceSnapshots).values({
      id: expiredId,
      productId,
      ownerOrganizationId: buyerB.organizationId,
      supplierOrganizationId: supplier.organizationId,
      source: "OWN_QUOTE",
      visibility: "TENANT_PRIVATE",
      unitPriceCents: 2000,
      normalizedUnitPriceCents: "20.0000",
      baseUnit: "UN",
      packUnit: "CX",
      packQuantity: "100",
      quantity: "10",
      freightType: "FOB",
      freightCents: null,
      taxesIncluded: null,
      unavailableComponents: ["taxes", "freight"],
      observedAt: new Date(Date.now() - 20 * 86_400_000),
      validUntil: new Date(Date.now() - 10 * 86_400_000),
      retainUntil: new Date(Date.now() + 300 * 86_400_000),
    });

    activeCookie = buyerB.token;
    const withExpiredRes = await getPriceHistoryRoute(
      request(
        "GET",
        `/api/products/${productId}/price-history?source=OWN_QUOTE`,
      ),
      params(productId),
    );
    expect(withExpiredRes.status).toBe(200);
    const withExpired = await withExpiredRes.json();
    expect(withExpired.entries).toHaveLength(1);
    expect(withExpired.entries[0].isExpired).toBe(true);
    expect(withExpired.entries[0].status).toBe("EXPIRED");
    expect(withExpired.summary.expiredCount).toBe(1);
    expect(withExpired.summary.activeCount).toBe(0);

    const activeOnlyRes = await getPriceHistoryRoute(
      request(
        "GET",
        `/api/products/${productId}/price-history?source=OWN_QUOTE&includeExpired=false`,
      ),
      params(productId),
    );
    expect(activeOnlyRes.status).toBe(200);
    const activeOnly = await activeOnlyRes.json();
    expect(activeOnly.entries).toHaveLength(0);
  });

  it("rejects anonymous (401) and suspended organization (403) callers", async () => {
    activeCookie = undefined;
    const anonRes = await getPriceHistoryRoute(
      request("GET", `/api/products/${productId}/price-history`),
      params(productId),
    );
    expect(anonRes.status).toBe(401);

    activeCookie = suspendedBuyer.token;
    const suspendedRes = await getPriceHistoryRoute(
      request("GET", `/api/products/${productId}/price-history`),
      params(productId),
    );
    expect(suspendedRes.status).toBe(403);
  });

  it("follows LGPD export, anonymization and retention purge rules", async () => {
    const db = getDb();

    // LGPD export for Buyer A includes its own snapshots and never Buyer B's
    const exportA = await buildOrganizationExportPayload(
      db,
      { organizationId: buyerA.organizationId },
      randomUUID(),
    );
    expect(exportA.records.priceHistorySnapshots.length).toBeGreaterThanOrEqual(
      2,
    );
    expect(
      exportA.records.priceHistorySnapshots.some(
        (s) => Number(s.normalizedUnitPriceCents) === 20,
      ),
    ).toBe(false);
    expect(exportA.retentionPolicy.priceHistoryRetentionDays).toBe(365);

    // Retention purge removes only snapshots whose retain_until <= now
    const staleId = randomUUID();
    await db.insert(productPriceSnapshots).values({
      id: staleId,
      productId,
      ownerOrganizationId: buyerB.organizationId,
      supplierOrganizationId: supplier.organizationId,
      source: "OWN_QUOTE",
      visibility: "TENANT_PRIVATE",
      unitPriceCents: 3000,
      normalizedUnitPriceCents: "30.0000",
      baseUnit: "UN",
      packUnit: "CX",
      packQuantity: "100",
      quantity: "1",
      observedAt: new Date(Date.now() - 400 * 86_400_000),
      retainUntil: new Date(Date.now() - 1000),
    });
    const purged = await purgeExpiredPriceSnapshots(db);
    expect(purged.deletedCount).toBe(1);

    // Anonymizing Buyer A (who has an active purchase order within fiscal retention)
    // deletes OWN_QUOTE snapshots but preserves PURCHASED_ORDER snapshots!
    await db.transaction(async (tx) => {
      await anonymizeOrganizationInTx(tx, buyerA.organizationId);
    });
    const remainingBuyerA = await db
      .select({ source: productPriceSnapshots.source })
      .from(productPriceSnapshots)
      .where(
        eq(productPriceSnapshots.ownerOrganizationId, buyerA.organizationId),
      );
    expect(remainingBuyerA.map((r) => r.source)).toEqual(["PURCHASED_ORDER"]);

    // Anonymizing Buyer B (no purchase orders) removes all its snapshots
    await db.transaction(async (tx) => {
      await anonymizeOrganizationInTx(tx, buyerB.organizationId);
    });
    const remainingBuyerB = await db
      .select({ id: productPriceSnapshots.id })
      .from(productPriceSnapshots)
      .where(
        eq(productPriceSnapshots.ownerOrganizationId, buyerB.organizationId),
      );
    expect(remainingBuyerB).toHaveLength(0);
  });
});
