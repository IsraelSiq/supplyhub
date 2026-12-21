import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as magicSubmit } from "@/app/api/magic/route";
import { closeDb, getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  memberships,
  organizations,
  outboxEvents,
  productAliases,
  purchaseOrders,
  rfqInvites,
  segments,
  supplierCoverageAreas,
  supplierOffers,
  users,
} from "@/db/schema";
import type { TenantIdentity } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  checkout,
  readComparison,
  readOrders,
  requote,
  updateOrderStatus,
} from "@/modules/orders/service";
import { quoteInput } from "@/modules/quotes/input";
import { readInvitation, submitQuote } from "@/modules/quotes/service";
import { sendInput } from "./input";
import { previewSuppliers, searchBasketProducts } from "./matching";
import { buyerBasket, listSupplierInvites, sendRfq } from "./service";

const url = process.env.AUTH_ORGS_TEST_DATABASE_URL;
const origin = "http://localhost:3000";

describe.skipIf(!url)("fluxo de cotação em PostgreSQL", () => {
  const dbName = `supplyhub_rfq_test_${randomUUID().replaceAll("-", "")}`;
  let admin: postgres.Sql | undefined;
  let created = false;
  let buyer: TenantIdentity;
  let first: TenantIdentity;
  let second: TenantIdentity;
  let outside: TenantIdentity;
  let productId: string;
  let alternateId: string;

  async function organization(
    index: number,
    isBuyer = false,
    isSupplier = false,
  ) {
    const db = getDb();
    const [org] = await db
      .insert(organizations)
      .values({
        legalName: `Empresa ${index}`,
        cnpj: String(index).padStart(14, "0"),
        email: `empresa${index}@example.test`,
        whatsapp: "11912345678",
        isBuyer,
        isSupplier,
        status: "ACTIVE",
      })
      .returning({ id: organizations.id });
    const [user] = await db
      .insert(users)
      .values({
        name: `Usuário ${index}`,
        email: `user${index}@example.test`,
      })
      .returning({ id: users.id });
    const identity = { organizationId: org.id, userId: user.id };
    await db.insert(memberships).values({ ...identity, role: "OWNER" });
    return identity;
  }

  beforeAll(async () => {
    const dbUrl = new URL(url!);
    admin = postgres(dbUrl.toString(), { max: 1 });
    await admin`CREATE DATABASE ${admin(dbName)}`;
    created = true;
    dbUrl.pathname = `/${dbName}`;
    vi.stubEnv("DATABASE_URL", dbUrl.toString());
    vi.stubEnv("NEXT_PUBLIC_APP_URL", origin);
    vi.stubEnv("NOTIFICATIONS_MAGIC_SECRET", "ab".repeat(32));
    vi.stubEnv("RFQ_MAX_SUPPLIERS", "2");
    const db = getDb();
    await migrate(db, { migrationsFolder: "drizzle" });

    [buyer, first, second, outside] = await Promise.all([
      organization(1, true, true),
      organization(2, true, true),
      organization(3, false, true),
      organization(4, true, true),
    ]);
    const [segment] = await db
      .insert(segments)
      .values({ name: "Limpeza", slug: "limpeza" })
      .returning();
    const [category] = await db
      .insert(categories)
      .values({
        name: "Essenciais",
        slug: "essenciais",
        segmentId: segment.id,
      })
      .returning();
    const products = await db
      .insert(canonicalProducts)
      .values([
        { name: "Produto A", categoryId: category.id },
        { name: "Produto B", categoryId: category.id },
      ])
      .returning();
    [productId, alternateId] = products.map((row) => row.id);
    await db.insert(supplierOffers).values([
      { supplierOrganizationId: first.organizationId, productId },
      { supplierOrganizationId: second.organizationId, productId: alternateId },
      { supplierOrganizationId: outside.organizationId, productId },
      { supplierOrganizationId: buyer.organizationId, productId },
    ]);
    await db.insert(supplierCoverageAreas).values([
      {
        organizationId: first.organizationId,
        type: "STATE",
        state: "SP",
      },
      {
        organizationId: second.organizationId,
        type: "CEP_RANGE",
        cepStart: "01000000",
        cepEnd: "01999999",
      },
      {
        organizationId: outside.organizationId,
        type: "STATE",
        state: "RJ",
      },
      {
        organizationId: outside.organizationId,
        type: "CITY",
        state: "SP",
        city: "Campinas",
      },
      { organizationId: buyer.organizationId, type: "BRASIL" },
    ]);
  }, 30_000);

  afterAll(async () => {
    await closeDb();
    if (created && admin) await admin`DROP DATABASE ${admin(dbName)}`;
    await admin?.end();
    vi.unstubAllEnvs();
  });

  it("encontra produtos na cesta por nomes sem acento, erros de digitação, apelidos e EAN", async () => {
    const db = getDb();
    const [existing] = await db
      .select({ categoryId: canonicalProducts.categoryId })
      .from(canonicalProducts)
      .where(eq(canonicalProducts.id, productId));
    const product = {
      name: "Luva de procedimento nitrílica M",
      gtinEan: "7891234567895",
      categoryId: existing.categoryId,
    };
    const [inserted] = await db
      .insert(canonicalProducts)
      .values(product)
      .returning({ id: canonicalProducts.id });
    await db
      .insert(productAliases)
      .values({ productId: inserted.id, alias: "barreira clínica" });

    for (const query of [
      "luva nitrilica",
      "luva nitrilcia",
      "barreira clinica",
      product.gtinEan,
    ]) {
      expect((await searchBasketProducts(query))[0]).toEqual({
        id: inserted.id,
        name: product.name,
        unit: "UN",
        category: "Essenciais",
      });
    }
  });

  it("filtra cobertura/UF e catálogo, admite equivalentes e limita broadcast", async () => {
    const input = sendInput.parse({
      title: "Matching",
      cep: "01001-000",
      city: "São Paulo",
      deadlineAt: "2099-01-01T00:00:00Z",
      mode: "BROADCAST",
      items: [{ productId, quantity: 1 }],
    });
    const preview = await previewSuppliers(buyer, input);
    expect(preview.suppliers.map(({ id, exact }) => [id, exact])).toEqual([
      [first.organizationId, 1],
      [second.organizationId, 0],
    ]);
    expect(
      (
        await previewSuppliers(buyer, {
          ...input,
          cep: "13010000",
          city: "Campinas",
        })
      ).suppliers,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: outside.organizationId }),
      ]),
    );
    expect(
      (
        await previewSuppliers(buyer, {
          ...input,
          cep: "20000000",
          city: undefined,
        })
      ).suppliers.map((row) => row.id),
    ).toEqual([outside.organizationId]);
    await expect(
      sendRfq(buyer, {
        ...input,
        mode: "TARGETED",
        supplierIds: [outside.organizationId],
      }),
    ).rejects.toMatchObject({ status: 400 });
    vi.stubEnv("RFQ_MAX_SUPPLIERS", "1");
    try {
      const result = await sendRfq(buyer, input);
      expect(result.invites).toHaveLength(1);
      expect(result.invites[0].supplierName).toBe("Empresa 2");
    } finally {
      vi.stubEnv("RFQ_MAX_SUPPLIERS", "2");
    }
  });

  it("pede a cidade antes de comparar ou enviar quando a cobertura municipal pode mudar os resultados", async () => {
    const input = sendInput.parse({
      title: "Cobertura municipal",
      cep: "13010000",
      deadlineAt: "2099-01-01T00:00:00Z",
      mode: "BROADCAST",
      items: [{ productId, quantity: 1 }],
    });
    const missingCity = {
      status: 400,
      message:
        "Informe a cidade de entrega para verificar a cobertura dos fornecedores.",
    };
    await expect(previewSuppliers(buyer, input)).rejects.toMatchObject(
      missingCity,
    );
    await expect(sendRfq(buyer, input)).rejects.toMatchObject(missingCity);
    const sent = await sendRfq(buyer, { ...input, city: "Campinas" });
    expect(sent.invites.map((invite) => invite.supplierName).sort()).toEqual([
      "Empresa 2",
      "Empresa 4",
    ]);
  });

  it("isola convites e preços, fecha split atomicamente, mantém snapshots e recota", async () => {
    const input = sendInput.parse({
      title: "Compra",
      cep: "01001000",
      city: "São Paulo",
      deadlineAt: "2099-01-01T00:00:00Z",
      mode: "TARGETED",
      notes: "Priorizar entrega no turno da manhã.",
      items: [
        {
          productId,
          quantity: 11,
          notes: "Manter a mesma especificação da compra anterior.",
        },
        { description: "Item livre", quantity: 1, unit: "G" },
      ],
      supplierIds: [first.organizationId, second.organizationId],
    });
    const sent = await sendRfq(buyer, input);
    const from = async (identity: TenantIdentity) =>
      (await listSupplierInvites(identity)).find(
        (item) => item.title === "Compra",
      )!;
    const a = await from(first);
    const b = await from(second);
    expect(await from(outside)).toBeUndefined();
    await expect(
      readInvitation({ identity: first, inviteId: b.id }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(readComparison(first, sent.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(JSON.stringify(b)).not.toContain(first.organizationId);
    const message = new URL(
      sent.invites.find((invite) => invite.supplierName === "Empresa 2")!
        .whatsAppUrl,
    ).searchParams.get("text")!;
    const token = message.match(/responder\/([A-Za-z0-9_-]{43})/)![1];
    const scoped = await readInvitation({ token });
    expect(scoped.id).toBe(a.id);
    const stored = await getDb()
      .select()
      .from(rfqInvites)
      .where(eq(rfqInvites.id, a.id));
    expect(stored[0].magicTokenHash).toMatch(/^[a-f0-9]{64}$/);
    const events = await getDb()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, a.id));
    expect(events[0]).toMatchObject({
      type: "RFQ_INVITE_SENT",
      channel: "EMAIL",
    });
    expect(JSON.stringify(events)).not.toContain(token);

    const terms = {
      freightType: "FIXED",
      freightCents: 300,
      deliveryDays: 2,
      validUntil: "2099-01-02",
      paymentTerms: [
        { method: "PIX" },
        {
          method: "BOLETO_FATURADO",
          dueDays: [28, 56],
          requiresCreditAnalysis: true,
        },
      ],
    };
    const [item1, item2] = scoped.items.map((item) => item.id);
    const available = {
      availability: "AVAILABLE",
      packUnit: "CX",
      packQuantity: 1,
    };
    const quoteA = {
      ...terms,
      minOrderCents: 2000,
      items: [
        {
          ...available,
          rfqItemId: item1,
          packQuantity: 5,
          unitPriceCents: 1000,
          tiers: [{ minQuantity: 3, maxQuantity: null, unitPriceCents: 800 }],
        },
        { ...available, rfqItemId: item2, unitPriceCents: 3000 },
      ],
    };
    const submitted = await magicSubmit(
      new Request(`${origin}/api/magic`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ token, quote: quoteA }),
      }),
    );
    expect(submitted.status, await submitted.clone().text()).toBe(201);
    await expect(readInvitation({ token })).rejects.toMatchObject({
      status: 410,
    });
    const qb = await submitQuote(
      { identity: second, inviteId: b.id },
      quoteInput.parse({
        ...terms,
        minOrderCents: 100,
        items: [
          { rfqItemId: item1, availability: "UNAVAILABLE" },
          {
            ...available,
            rfqItemId: item2,
            unitPriceCents: 200,
            availability: "EQUIVALENT",
            equivalentDescription: "Alternativo",
            equivalentBrand: "Marca",
          },
        ],
      }),
    );
    const privateRows = await withTenant(first, "company:read", async (tx) => ({
      quotes: await tx.execute(
        sql`select id from quotes where rfq_id = ${sent.id}`,
      ),
      invites: await tx.execute(
        sql`select id from rfq_invites where rfq_id = ${sent.id}`,
      ),
    }));
    expect(privateRows.quotes).toHaveLength(1);
    expect(privateRows.invites).toEqual([{ id: a.id }]);
    expect(privateRows.quotes[0].id).not.toEqual(qb.id);
    const { plans } = await readComparison(buyer, sent.id);
    expect(plans.single?.totalCents).toBe(5700);
    expect(plans.split).toMatchObject({
      totalCents: 3200,
      awards: [
        { lines: [{ packs: 3, normalizedUnitPriceCents: 160 }] },
        { quoteId: qb.id },
      ],
    });
    const expected = Object.fromEntries(
      plans.split!.awards.flatMap((award) =>
        award.lines.map((line) => [line.rfqItemId, award.quoteId]),
      ),
    );
    await expect(checkout(buyer, sent.id, "split", {})).rejects.toMatchObject({
      status: 409,
    });
    const close = await Promise.allSettled([
      checkout(buyer, sent.id, "split", expected),
      checkout(buyer, sent.id, "split", expected),
    ]);
    expect(close.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(
      (
        await getDb()
          .select()
          .from(rfqInvites)
          .where(eq(rfqInvites.rfqId, sent.id))
      ).every((row) => row.revokedAt),
    ).toBe(true);
    expect(await readOrders(buyer, "buyer")).toHaveLength(2);
    const [own] = await readOrders(first, "supplier");
    const [other] = await readOrders(second, "supplier");
    expect(other.items[0]).toMatchObject({
      packQuantity: "1.000",
      baseUnit: "G",
    });
    expect(own.termsSnapshot).toMatchObject({
      minOrderCents: 2000,
      paymentTerms: expect.arrayContaining([
        expect.objectContaining({
          method: "BOLETO_FATURADO",
          dueDays: [28, 56],
        }),
      ]),
    });
    expect(own.items[0]).toMatchObject({
      quantity: "3.000",
      unitPriceCents: 800,
    });
    await expect(readOrders(first, "supplier", other.id)).rejects.toMatchObject(
      { status: 404 },
    );
    await expect(
      updateOrderStatus(second, own.id, "CONFIRMED"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      updateOrderStatus(first, own.id, "SHIPPED"),
    ).rejects.toMatchObject({ status: 409 });
    for (const status of [
      "CONFIRMED",
      "INVOICED",
      "SHIPPED",
      "DELIVERED",
    ] as const)
      await expect(
        updateOrderStatus(first, own.id, status),
      ).resolves.toMatchObject({ status });
    await expect(
      getDb()
        .update(purchaseOrders)
        .set({ totalCents: 1 })
        .where(eq(purchaseOrders.id, own.id)),
    ).rejects.toThrow();
    const draft = await requote(buyer, own.id);
    const basket = await buyerBasket(buyer, draft.id);
    expect(basket.rfq).toMatchObject({
      status: "DRAFT",
      notes: "Priorizar entrega no turno da manhã.",
    });
    expect(basket.items).toMatchObject([
      {
        productId,
        quantity: "11.000",
        notes: "Manter a mesma especificação da compra anterior.",
      },
    ]);
    await getDb()
      .update(canonicalProducts)
      .set({ baseUnit: "KG" })
      .where(eq(canonicalProducts.id, productId));
    const copiedItems = basket.items.map((item) => ({
      productId: item.productId!,
      quantity: Number(item.quantity),
      unit: item.unit,
    }));
    await expect(
      sendRfq(buyer, { ...input, draftId: draft.id, items: copiedItems }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("UN → KG"),
    });
    expect((await buyerBasket(buyer, draft.id)).items).toMatchObject([
      { productId, quantity: "11.000", unit: "UN" },
    ]);
  });
});
