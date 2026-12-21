import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DELETE as deleteCategory,
  PATCH as patchCategory,
} from "@/app/api/categories/[id]/route";
import {
  GET as listCategories,
  POST as postCategory,
} from "@/app/api/categories/route";
import {
  DELETE as deleteOffer,
  GET as getOffer,
  PATCH as patchOffer,
} from "@/app/api/offers/[id]/route";
import { GET as exportOffers } from "@/app/api/offers/export/route";
import { POST as importOffers } from "@/app/api/offers/import/route";
import { GET as listOffers, POST as postOffer } from "@/app/api/offers/route";
import {
  DELETE as deleteProduct,
  PATCH as patchProduct,
} from "@/app/api/products/[id]/route";
import {
  GET as listProducts,
  POST as postProduct,
} from "@/app/api/products/route";
import { getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  organizations,
  segments,
  supplierOfferPriceTiers,
  supplierOffers,
} from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { parseCsvMatrix, SUPPLIER_CATALOG_CSV_HEADER } from "@/modules/catalog";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  params,
  promoteToPlatformAdmin,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

function as(token: string | undefined) {
  cookie.value = token;
}

describe.skipIf(!managementUrl)("RBAC das rotas de catálogo", () => {
  let drop: (() => Promise<void>) | undefined;
  let supplierA: Awaited<ReturnType<typeof registerCompany>>;
  let supplierB: Awaited<ReturnType<typeof registerCompany>>;
  let buyer: Awaited<ReturnType<typeof registerCompany>>;
  let admin: Awaited<ReturnType<typeof registerCompany>>;
  let salesAgent: string;
  let viewer: string;
  let segmentId: string;
  let categoryId: string;
  let productId: string;
  let offerB: string;
  let inactiveOfferB: string;

  beforeAll(async () => {
    drop = await createTestDatabase("supplyhub_catalog_rbac");
    as(undefined);
    supplierA = await registerCompany(11111111, "SUPPLIER");
    supplierB = await registerCompany(22222222, "HYBRID");
    buyer = await registerCompany(33333333, "BUYER");
    admin = await registerCompany(44444444, "BUYER");
    await promoteToPlatformAdmin(admin.userId);
    salesAgent = (
      await addMember(
        supplierA.organizationId,
        "SALES_AGENT",
        "sales@a.example",
      )
    ).token;
    viewer = (
      await addMember(supplierA.organizationId, "VIEWER", "viewer@a.example")
    ).token;

    const db = getDb();
    await db
      .update(organizations)
      .set({ status: "ACTIVE" })
      .where(eq(organizations.id, supplierB.organizationId));
    [{ id: segmentId }] = await db
      .insert(segments)
      .values({ slug: "escritorio", name: "Escritório" })
      .returning({ id: segments.id });
    [{ id: categoryId }] = await db
      .insert(categories)
      .values({ segmentId, slug: "papel", name: "Papel" })
      .returning({ id: categories.id });
    [{ id: productId }] = await db
      .insert(canonicalProducts)
      .values({ categoryId, name: "Papel A4 75g", baseUnit: "UN" })
      .returning({ id: canonicalProducts.id });
    [{ id: offerB }, { id: inactiveOfferB }] = await db
      .insert(supplierOffers)
      .values([
        {
          supplierOrganizationId: supplierB.organizationId,
          productId,
          packUnit: "CX",
          packQuantity: "10",
        },
        {
          supplierOrganizationId: supplierB.organizationId,
          productId,
          packUnit: "UN",
          packQuantity: "1",
          isActive: false,
        },
      ])
      .returning({ id: supplierOffers.id });
  }, 60_000);

  afterAll(async () => {
    await drop?.();
  });

  const category = () => ({ segmentId, name: "Canetas", slug: "canetas" });

  it("aplica isolamento de catálogo diretamente no papel do banco", async () => {
    const db = getDb();
    await db.insert(supplierOfferPriceTiers).values({
      offerId: offerB,
      minQuantity: 1,
      unitPriceCents: 1000,
    });

    expect(
      await withTenant(supplierB, "company:read", async (tx) => ({
        offers: (
          await tx.select({ id: supplierOffers.id }).from(supplierOffers)
        )
          .map(({ id }) => id)
          .sort(),
        tiers: await tx
          .select({ offerId: supplierOfferPriceTiers.offerId })
          .from(supplierOfferPriceTiers),
      })),
    ).toEqual({
      offers: [offerB, inactiveOfferB].sort(),
      tiers: [{ offerId: offerB }],
    });

    await withTenant(supplierA, "company:read", async (tx) => {
      expect(await tx.select().from(supplierOffers)).toEqual([]);
      expect(await tx.select().from(supplierOfferPriceTiers)).toEqual([]);
      expect(
        await tx
          .update(supplierOffers)
          .set({ sku: "NÃO PERMITIDO" })
          .where(eq(supplierOffers.id, offerB))
          .returning(),
      ).toEqual([]);
      expect(
        await tx
          .delete(supplierOffers)
          .where(eq(supplierOffers.id, inactiveOfferB))
          .returning(),
      ).toEqual([]);
      await expect(
        tx.transaction((sp) =>
          sp.insert(supplierOffers).values({
            supplierOrganizationId: supplierB.organizationId,
            productId,
            packUnit: "FD",
          }),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(
        tx.transaction((sp) =>
          sp.insert(supplierOfferPriceTiers).values({
            offerId: offerB,
            minQuantity: 2,
            unitPriceCents: 900,
          }),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
      await expect(
        tx.transaction((sp) =>
          sp
            .update(canonicalProducts)
            .set({ name: "NÃO PERMITIDO" })
            .where(eq(canonicalProducts.id, productId)),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    });

    await withTenant(buyer, "company:read", async (tx) => {
      expect(
        await tx.select({ id: canonicalProducts.id }).from(canonicalProducts),
      ).toContainEqual({ id: productId });
      await expect(
        tx.transaction((sp) =>
          sp
            .insert(canonicalProducts)
            .values({ categoryId, name: "NÃO PERMITIDO" }),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    });
  });

  it("restringe a escrita de categorias à administração da plataforma", async () => {
    as(undefined);
    expect(
      (await listCategories(request("GET", "/api/categories"))).status,
    ).toBe(200);
    expect(
      (await postCategory(request("POST", "/api/categories", category())))
        .status,
    ).toBe(401);

    for (const token of [supplierA.token, buyer.token]) {
      as(token);
      const denied = await postCategory(
        request("POST", "/api/categories", category()),
      );
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
      expect(
        (
          await patchCategory(
            request("PATCH", `/api/categories/${categoryId}`, { name: "X" }),
            params(categoryId),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await deleteCategory(
            request("DELETE", `/api/categories/${categoryId}`),
            params(categoryId),
          )
        ).status,
      ).toBe(403);
    }

    as(admin.token);
    expect(
      (
        await postCategory(
          request(
            "POST",
            "/api/categories",
            category(),
            "https://evil.example",
          ),
        )
      ).status,
    ).toBe(403);
    const created = await postCategory(
      request("POST", "/api/categories", category()),
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { category: saved } = await created.json();
    const renamed = await patchCategory(
      request("PATCH", `/api/categories/${saved.id}`, {
        name: "Canetas e marcadores",
      }),
      params(saved.id),
    );
    expect(renamed.status).toBe(200);
    expect(
      (
        await deleteCategory(
          request("DELETE", `/api/categories/${saved.id}`),
          params(saved.id),
        )
      ).status,
    ).toBe(200);
  });

  it("exige fornecedor autorizado ou admin para criar produtos e admin para editar", async () => {
    const product = (name: string) => ({ categoryId, name, baseUnit: "UN" });
    as(undefined);
    expect((await listProducts(request("GET", "/api/products"))).status).toBe(
      200,
    );
    expect(
      (await postProduct(request("POST", "/api/products", product("Clipes"))))
        .status,
    ).toBe(401);
    for (const token of [buyer.token, viewer]) {
      as(token);
      expect(
        (await postProduct(request("POST", "/api/products", product("Clipes"))))
          .status,
      ).toBe(403);
    }
    as(salesAgent);
    const created = await postProduct(
      request("POST", "/api/products", product("Clipes nº 2")),
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { product: saved } = await created.json();

    for (const token of [undefined, supplierA.token, salesAgent]) {
      as(token);
      const status = token ? 403 : 401;
      expect(
        (
          await patchProduct(
            request("PATCH", `/api/products/${saved.id}`, { name: "Alterado" }),
            params(saved.id),
          )
        ).status,
      ).toBe(status);
      expect(
        (
          await deleteProduct(
            request("DELETE", `/api/products/${saved.id}`),
            params(saved.id),
          )
        ).status,
      ).toBe(status);
    }

    as(admin.token);
    expect(
      (
        await patchProduct(
          request("PATCH", `/api/products/${saved.id}`, {
            name: "Clipes nº 3",
          }),
          params(saved.id),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await deleteProduct(
          request("DELETE", `/api/products/${saved.id}`),
          params(saved.id),
        )
      ).status,
    ).toBe(200);
  });

  it("hides suspended suppliers and their active offers from public responses", async () => {
    const db = getDb();
    await db
      .update(organizations)
      .set({ status: "SUSPENDED" })
      .where(eq(organizations.id, supplierB.organizationId));
    try {
      for (const [token, visible] of [
        [undefined, false],
        [buyer.token, false],
        [supplierA.token, false],
        [admin.token, true],
      ] as const) {
        as(token);
        const path = `/api/offers?supplierOrganizationId=${supplierB.organizationId}`;
        const list = await listOffers(request("GET", path));
        expect(list.status).toBe(200);
        const { offers, suppliers } = (await list.json()) as {
          offers: { id: string }[];
          suppliers: { id: string }[];
        };
        expect(offers.some(({ id }) => id === offerB)).toBe(visible);
        expect(
          suppliers.some(({ id }) => id === supplierB.organizationId),
        ).toBe(visible);
        const detail = await getOffer(
          request("GET", `/api/offers/${offerB}`),
          params(offerB),
        );
        expect(detail.status).toBe(visible ? 200 : 404);
      }
    } finally {
      await db
        .update(organizations)
        .set({ status: "ACTIVE" })
        .where(eq(organizations.id, supplierB.organizationId));
    }
  });

  it("isola ofertas ao fornecedor da sessão com papéis OWNER, ADMIN e SALES_AGENT", async () => {
    const offer = (extra: object = {}) => ({
      productId,
      priceMode: "PUBLIC_PRICE",
      referencePriceCents: 2590,
      packUnit: "PCT",
      packQuantity: 500,
      ...extra,
    });

    as(undefined);
    expect(
      (await postOffer(request("POST", "/api/offers", offer()))).status,
    ).toBe(401);
    as(buyer.token);
    expect(
      (await postOffer(request("POST", "/api/offers", offer()))).status,
    ).toBe(403);
    as(viewer);
    expect(
      (await postOffer(request("POST", "/api/offers", offer()))).status,
    ).toBe(403);

    as(supplierA.token);
    expect(
      (
        await postOffer(
          request(
            "POST",
            "/api/offers",
            offer({ supplierOrganizationId: supplierB.organizationId }),
          ),
        )
      ).status,
    ).toBe(403);
    const ownerOffer = await postOffer(request("POST", "/api/offers", offer()));
    expect(ownerOffer.status, await ownerOffer.clone().text()).toBe(201);
    expect((await ownerOffer.json()).offer.supplierOrganizationId).toBe(
      supplierA.organizationId,
    );

    as(salesAgent);
    const agentOffer = await postOffer(
      request(
        "POST",
        "/api/offers",
        offer({
          packUnit: "CX",
          packQuantity: 5,
          supplierOrganizationId: supplierA.organizationId,
        }),
      ),
    );
    expect(agentOffer.status, await agentOffer.clone().text()).toBe(201);
    const { offer: agentSaved } = await agentOffer.json();
    expect(
      (
        await patchOffer(
          request("PATCH", `/api/offers/${agentSaved.id}`, { isActive: false }),
          params(agentSaved.id),
        )
      ).status,
    ).toBe(200);

    for (const id of [offerB, inactiveOfferB]) {
      expect(
        (
          await patchOffer(
            request("PATCH", `/api/offers/${id}`, { sku: "ROUBO" }),
            params(id),
          )
        ).status,
      ).toBe(404);
      expect(
        (await deleteOffer(request("DELETE", `/api/offers/${id}`), params(id)))
          .status,
      ).toBe(404);
    }
    const [untouched] = await getDb()
      .select({ sku: supplierOffers.sku })
      .from(supplierOffers)
      .where(eq(supplierOffers.id, offerB));
    expect(untouched.sku).toBeNull();

    const own = await (await listOffers(request("GET", "/api/offers"))).json();
    expect(
      own.offers.every(
        (o: { supplierOrganizationId: string }) =>
          o.supplierOrganizationId === supplierA.organizationId,
      ),
    ).toBe(true);
    expect(own.offers).toHaveLength(2);
    expect(own.suppliers.map((s: { id: string }) => s.id)).toEqual([
      supplierA.organizationId,
    ]);

    const othersAsSupplier = await (
      await listOffers(
        request(
          "GET",
          `/api/offers?supplierOrganizationId=${supplierB.organizationId}`,
        ),
      )
    ).json();
    expect(othersAsSupplier.offers.map((o: { id: string }) => o.id)).toEqual([
      offerB,
    ]);
    expect(
      (
        await getOffer(
          request("GET", `/api/offers/${inactiveOfferB}`),
          params(inactiveOfferB),
        )
      ).status,
    ).toBe(404);

    as(undefined);
    const anonymous = await (
      await listOffers(request("GET", "/api/offers?activeOnly=false"))
    ).json();
    expect(anonymous.suppliers).toContainEqual(
      expect.objectContaining({ id: supplierB.organizationId }),
    );
    expect(
      anonymous.offers.every((o: { isActive: boolean }) => o.isActive),
    ).toBe(true);
    expect(
      (await getOffer(request("GET", `/api/offers/${offerB}`), params(offerB)))
        .status,
    ).toBe(200);
    expect(
      (
        await getOffer(
          request("GET", `/api/offers/${agentSaved.id}`),
          params(agentSaved.id),
        )
      ).status,
    ).toBe(404);

    as(supplierB.token);
    expect(
      (
        await getOffer(
          request("GET", `/api/offers/${inactiveOfferB}`),
          params(inactiveOfferB),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await deleteOffer(
          request("DELETE", `/api/offers/${agentSaved.id}`),
          params(agentSaved.id),
        )
      ).status,
    ).toBe(404);

    as(supplierA.token);
    expect(
      (
        await deleteOffer(
          request("DELETE", `/api/offers/${agentSaved.id}`),
          params(agentSaved.id),
        )
      ).status,
    ).toBe(200);
  });

  it("exporta CSV apenas da empresa da sessão e bloqueia acesso cross-tenant", async () => {
    const db = getDb();
    await db
      .update(supplierOffers)
      .set({ sku: "B-ONLY" })
      .where(eq(supplierOffers.id, offerB));
    await db.insert(supplierOffers).values([
      {
        supplierOrganizationId: supplierA.organizationId,
        productId,
        sku: "A-EXPORT",
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 1299,
        packUnit: "FD",
        packQuantity: "7",
        minOrderQuantity: 3,
      },
      {
        supplierOrganizationId: supplierA.organizationId,
        productId,
        sku: "A-INACTIVE",
        priceMode: "ON_QUOTE",
        packUnit: "SC",
        packQuantity: "20",
        isActive: false,
      },
    ]);

    as(undefined);
    expect(
      (await exportOffers(request("GET", "/api/offers/export"))).status,
    ).toBe(401);
    as(buyer.token);
    expect(
      (await exportOffers(request("GET", "/api/offers/export"))).status,
    ).toBe(403);
    as(viewer);
    expect(
      (await exportOffers(request("GET", "/api/offers/export"))).status,
    ).toBe(200);

    as(supplierA.token);
    const crossTenant = await exportOffers(
      request(
        "GET",
        `/api/offers/export?supplierOrganizationId=${supplierB.organizationId}`,
      ),
    );
    expect(crossTenant.status).toBe(403);
    expect(await crossTenant.json()).toMatchObject({
      error: { code: "FORBIDDEN" },
    });

    const response = await exportOffers(
      request(
        "GET",
        `/api/offers/export?supplierOrganizationId=${supplierA.organizationId}`,
      ),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toContain(
      "catalogo-fornecedor-supplyhub.csv",
    );

    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = await response.text();
    expect(csv.startsWith(SUPPLIER_CATALOG_CSV_HEADER)).toBe(true);
    const { rows } = parseCsvMatrix(csv);
    const exportedSkus = rows.slice(1).map((row) => row.cells[0]);
    expect(exportedSkus).toContain("A-EXPORT");
    expect(exportedSkus).not.toContain("B-ONLY");

    const rowA = rows.find((row) => row.cells[0] === "A-EXPORT")!.cells;
    expect(rowA.slice(8, 15)).toEqual([
      "UN",
      "FD",
      "7",
      "PUBLIC_PRICE",
      "12.99",
      "3",
      "",
    ]);

    const activeOnlyResponse = await exportOffers(
      request("GET", "/api/offers/export?activeOnly=true"),
    );
    expect(activeOnlyResponse.status).toBe(200);
    const activeOnlyCsv = await activeOnlyResponse.text();
    expect(activeOnlyCsv).toContain("A-EXPORT");
    expect(activeOnlyCsv).not.toContain("A-INACTIVE");
  });

  it("reimporta product_id e is_active sem trocar produto nem publicar oferta", async () => {
    const db = getDb();
    const [duplicateA, duplicateB] = await db
      .insert(canonicalProducts)
      .values([
        {
          categoryId,
          name: "Produto duplicado para exportação",
          brand: "Mesma marca",
          baseUnit: "UN",
        },
        {
          categoryId,
          name: "Produto duplicado para exportação",
          brand: "Mesma marca",
          baseUnit: "UN",
        },
      ])
      .returning({ id: canonicalProducts.id });

    const csvFor = (
      includeActive: boolean,
      price: string,
      productId = duplicateB.id,
    ) =>
      [
        `product_id,sku,product_name,brand,category_slug,base_unit,pack_unit,pack_quantity,price_mode,reference_price${includeActive ? ",is_active" : ""}`,
        `${productId},SKU-DUP-ROUNDTRIP,Produto duplicado para exportação,Mesma marca,papel,UN,BX,10,PUBLIC_PRICE,${price}${includeActive ? ",false" : ""}`,
      ].join("\n");

    as(supplierA.token);
    const response = await importOffers(
      request("POST", "/api/offers/import", {
        csv: csvFor(true, "10.00"),
        dryRun: false,
      }),
    );
    expect(response.status, await response.clone().text()).toBe(200);

    const importedOffers = await db
      .select({
        productId: supplierOffers.productId,
        isActive: supplierOffers.isActive,
        referencePriceCents: supplierOffers.referencePriceCents,
      })
      .from(supplierOffers)
      .where(
        and(
          eq(supplierOffers.sku, "SKU-DUP-ROUNDTRIP"),
          eq(supplierOffers.supplierOrganizationId, supplierA.organizationId),
        ),
      );
    expect(importedOffers).toEqual([
      {
        productId: duplicateB.id,
        isActive: false,
        referencePriceCents: 1000,
      },
    ]);
    expect(importedOffers[0].productId).not.toBe(duplicateA.id);

    const updateWithoutActive = await importOffers(
      request("POST", "/api/offers/import", {
        csv: csvFor(false, "11.00", duplicateB.id.toUpperCase()),
        dryRun: false,
      }),
    );
    expect(
      updateWithoutActive.status,
      await updateWithoutActive.clone().text(),
    ).toBe(200);
    const [updatedOffer] = await db
      .select({
        isActive: supplierOffers.isActive,
        referencePriceCents: supplierOffers.referencePriceCents,
      })
      .from(supplierOffers)
      .where(
        and(
          eq(supplierOffers.sku, "SKU-DUP-ROUNDTRIP"),
          eq(supplierOffers.supplierOrganizationId, supplierA.organizationId),
        ),
      );
    expect(updatedOffer).toEqual({
      isActive: false,
      referencePriceCents: 1100,
    });

    const missingProductId = "99999999-9999-4999-8999-999999999999";
    const wrongTargetResponse = await importOffers(
      request("POST", "/api/offers/import", {
        csv: [
          "product_id,sku,product_name,brand,category_slug,base_unit,price_mode,reference_price",
          `${missingProductId},SKU-UNKNOWN-ID,Produto duplicado para exportação,Mesma marca,papel,UN,PUBLIC_PRICE,12.00`,
        ].join("\n"),
        dryRun: false,
      }),
    );
    expect(wrongTargetResponse.status).toBe(200);
    const wrongTargetBody = await wrongTargetResponse.json();
    expect(wrongTargetBody.report.rows[0].status).toBe("error");
    expect(wrongTargetBody.report.rows[0].errors).toEqual(
      expect.arrayContaining([expect.stringContaining("product_id")]),
    );
    const wrongTargetOffers = await db
      .select({ id: supplierOffers.id })
      .from(supplierOffers)
      .where(
        and(
          eq(supplierOffers.sku, "SKU-UNKNOWN-ID"),
          eq(supplierOffers.supplierOrganizationId, supplierA.organizationId),
        ),
      );
    expect(wrongTargetOffers).toEqual([]);
  });

  it("importa CSV apenas para a empresa da sessão", async () => {
    const csv = [
      "sku,product_name,category_slug,base_unit,pack_unit,pack_quantity,price_mode,reference_price",
      "A4-500,Papel A4 75g,papel,UN,RESMA,500,PUBLIC_PRICE,29.90",
    ].join("\n");
    const body = (extra: object = {}) => ({ csv, dryRun: true, ...extra });

    as(undefined);
    expect(
      (await importOffers(request("POST", "/api/offers/import", body())))
        .status,
    ).toBe(401);
    as(buyer.token);
    expect(
      (await importOffers(request("POST", "/api/offers/import", body())))
        .status,
    ).toBe(403);
    as(supplierA.token);
    expect(
      (
        await importOffers(
          request(
            "POST",
            "/api/offers/import",
            body({ supplierOrganizationId: supplierB.organizationId }),
          ),
        )
      ).status,
    ).toBe(403);

    const form = new FormData();
    form.set("supplierOrganizationId", supplierB.organizationId);
    form.set("csv", csv);
    expect(
      (
        await importOffers(
          new Request("http://localhost:3000/api/offers/import", {
            method: "POST",
            headers: { Origin: "http://localhost:3000" },
            body: form,
          }),
        )
      ).status,
    ).toBe(403);

    const response = await importOffers(
      request("POST", "/api/offers/import", body()),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    expect((await response.json()).report).toBeDefined();
  });
});
