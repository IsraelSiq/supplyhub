import "dotenv/config";
import { eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db";
import { organizations, supplierCoverageAreas } from "@/db/schema/auth-orgs";
import {
  canonicalProducts,
  categories,
  productAliases,
  segments,
  supplierOffers,
} from "@/db/schema/catalog";
import { createCategory } from "./categories";
import { importOffersFromCsv } from "./csv-import";
import { createOffer } from "./offers";
import { createProduct } from "./products";
import {
  offerMatchesPriceFilter,
  parsePriceReaisToCents,
  productTextSearch,
  searchCatalog,
} from "./search";

async function canConnectDb(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  try {
    await getDb().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

const hasDb = await canConnectDb();

describe.skipIf(!hasDb)(
  "PostgreSQL multi-segment catalog search & CSV import",
  () => {
    const createdSegmentIds: string[] = [];
    const createdOrgIds: string[] = [];
    let vetSegmentId = "";
    let officeSegmentId = "";
    let rootVetCatId = "";
    let childRestrictedCatId = "";
    let officeCatId = "";
    let rsSupplierId = "";
    let brSupplierId = "";
    let paperProductId = "";

    beforeAll(async () => {
      const db = getDb();
      await migrate(db, { migrationsFolder: "drizzle" });

      const suffix = Date.now().toString(36);

      const [vetSeg] = await db
        .insert(segments)
        .values({
          slug: `test-vet-${suffix}`,
          name: `Saúde Animal Teste ${suffix}`,
          isRegulated: true,
        })
        .returning({ id: segments.id });
      vetSegmentId = vetSeg.id;
      createdSegmentIds.push(vetSegmentId);

      const [officeSeg] = await db
        .insert(segments)
        .values({
          slug: `test-office-${suffix}`,
          name: `Escritório Teste ${suffix}`,
          isRegulated: false,
        })
        .returning({ id: segments.id });
      officeSegmentId = officeSeg.id;
      createdSegmentIds.push(officeSegmentId);

      const rootVetCat = await createCategory(db, {
        segmentId: vetSegmentId,
        slug: `medicamentos-raiz-${suffix}`,
        name: "Medicamentos Raiz",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          especie: {
            label: "Espécie",
            type: "select",
            options: ["Cães", "Gatos"],
          },
        },
      });
      rootVetCatId = rootVetCat.id;

      const childCat = await createCategory(db, {
        segmentId: vetSegmentId,
        parentId: rootVetCatId,
        slug: `injetaveis-sub-${suffix}`,
        name: "Injetáveis Subcategoria",
        restrictionLevel: "RESTRICTED",
        requiredBuyerDocTypes: ["CRMV"],
        attributeSchema: {
          especie: {
            label: "Espécie",
            type: "select",
            options: ["Cães", "Gatos"],
          },
        },
      });
      childRestrictedCatId = childCat.id;

      const officeCat = await createCategory(db, {
        segmentId: officeSegmentId,
        slug: `papelaria-test-${suffix}`,
        name: "Papelaria Teste",
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {
          gramatura: { label: "Gramatura", type: "number", unit: "g/m²" },
        },
      });
      officeCatId = officeCat.id;

      const [rsOrg] = await db
        .insert(organizations)
        .values({
          legalName: `VetSul Test ${suffix}`,
          tradeName: `VetSul Test ${suffix}`,
          cnpj: `${Date.now()}`.slice(-14).padStart(14, "1"),
          isSupplier: true,
          isBuyer: false,
          status: "ACTIVE",
          state: "RS",
          city: "Porto Alegre",
        })
        .returning({ id: organizations.id });
      rsSupplierId = rsOrg.id;
      createdOrgIds.push(rsSupplierId);

      await db.insert(supplierCoverageAreas).values({
        organizationId: rsSupplierId,
        type: "STATE",
        state: "RS",
      });

      const [brOrg] = await db
        .insert(organizations)
        .values({
          legalName: `Nacional Test ${suffix}`,
          tradeName: `Nacional Test ${suffix}`,
          cnpj: `${Date.now() + 7}`.slice(-14).padStart(14, "2"),
          isSupplier: true,
          isBuyer: true,
          status: "ACTIVE",
          state: "SP",
          city: "São Paulo",
        })
        .returning({ id: organizations.id });
      brSupplierId = brOrg.id;
      createdOrgIds.push(brSupplierId);

      await db.insert(supplierCoverageAreas).values({
        organizationId: brSupplierId,
        type: "BRASIL",
      });

      const vetProd = await createProduct(db, {
        categoryId: childRestrictedCatId,
        name: `Vermífugo Injetável Canino ${suffix}`,
        brand: "VetPharma",
        gtinEan: "7899990001234",
        baseUnit: "ML",
        attributes: { especie: "Cães" },
        restricted: false,
        requiredBuyerDocTypes: ["MAPA"],
        aliases: ["vermifugo cao teste"],
      });

      const paperProd = await createProduct(db, {
        categoryId: officeCatId,
        name: `Papel Sulfite A4 Teste ${suffix}`,
        description: "Papel para impressoras a laser e jato de tinta.",
        brand: "Office",
        gtinEan: "7899990005678",
        baseUnit: "UN",
        attributes: { gramatura: 75 },
        restricted: false,
        requiredBuyerDocTypes: [],
        aliases: ["sulfite teste"],
      });
      paperProductId = paperProd.id;

      await createOffer(db, {
        supplierOrganizationId: rsSupplierId,
        productId: vetProd.id,
        sku: `RS-VERM-${suffix}`,
        priceMode: "ON_QUOTE",
        packUnit: "FR",
        packQuantity: 50,
        minOrderQuantity: 1,
        isActive: true,
        tiers: [],
      });

      await createOffer(db, {
        supplierOrganizationId: brSupplierId,
        productId: paperProd.id,
        sku: `BR-A4-${suffix}`,
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 2500,
        packUnit: "RESMA",
        packQuantity: 500,
        minOrderQuantity: 1,
        isActive: true,
        tiers: [
          { minQuantity: 1, maxQuantity: 9, unitPriceCents: 2500 },
          { minQuantity: 10, maxQuantity: null, unitPriceCents: 2200 },
        ],
      });
    });

    afterAll(async () => {
      const db = getDb();
      if (createdOrgIds.length > 0) {
        await db
          .delete(supplierOffers)
          .where(inArray(supplierOffers.supplierOrganizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }
      if (createdSegmentIds.length > 0) {
        const catRows = await db
          .select({ id: categories.id })
          .from(categories)
          .where(inArray(categories.segmentId, createdSegmentIds));
        const catIds = catRows.map((c) => c.id);
        if (catIds.length > 0) {
          await db
            .delete(canonicalProducts)
            .where(inArray(canonicalProducts.categoryId, catIds));
          // Delete children before parents
          await db
            .update(categories)
            .set({ parentId: null })
            .where(inArray(categories.id, catIds));
          await db.delete(categories).where(inArray(categories.id, catIds));
        }
        await db
          .delete(segments)
          .where(inArray(segments.id, createdSegmentIds));
      }
      await closeDb();
    });

    it("finds products with unaccent full-text and pg_trgm typo tolerance", async () => {
      const db = getDb();
      // Without accent
      const unaccentRes = await searchCatalog(db, { q: "vermifugo injetavel" });
      expect(unaccentRes.items.some((p) => p.gtinEan === "7899990001234")).toBe(
        true,
      );

      // With typo ("vermifgo" instead of "Vermífugo")
      const typoRes = await searchCatalog(db, { q: "vermifgo" });
      expect(typoRes.items.some((p) => p.gtinEan === "7899990001234")).toBe(
        true,
      );
    });

    it("filters by exact EAN/GTIN, category tree descendants, JSONB attributes, and restriction", async () => {
      const db = getDb();

      const byEan = await searchCatalog(db, { ean: "7899990001234" });
      expect(byEan.items).toHaveLength(1);
      expect(byEan.items[0].restriction.restricted).toBe(true);
      expect(byEan.items[0].restriction.requiredDocs.sort()).toEqual([
        "CRMV",
        "MAPA",
      ]);

      // Filtering by parent category must include products in child category
      const byParentCat = await searchCatalog(db, {
        categoryId: rootVetCatId,
        attributes: { especie: "Cães" },
      });
      expect(byParentCat.items).toHaveLength(1);
      expect(byParentCat.items[0].gtinEan).toBe("7899990001234");

      // Non-matching JSONB attribute returns 0
      const byWrongAttr = await searchCatalog(db, {
        categoryId: rootVetCatId,
        attributes: { especie: "Gatos" },
      });
      expect(byWrongAttr.items).toHaveLength(0);
    });

    it("ranks the exact EAN ahead of a longer GTIN that shares its prefix", async () => {
      const db = getDb();
      const ean = "7891234504321";
      const longerGtin = `${ean}8`;
      await db.insert(canonicalProducts).values([
        { name: "Zebra", categoryId: officeCatId, gtinEan: ean },
        {
          name: `Embalagem ${ean}`,
          categoryId: officeCatId,
          gtinEan: longerGtin,
        },
      ]);

      const result = await searchCatalog(db, {
        q: ean,
        categoryId: officeCatId,
      });
      expect(result.items.map((item) => item.gtinEan)).toEqual([
        ean,
        longerGtin,
      ]);
    });

    it("finds a single catalog product by id with its details and active offers", async () => {
      const db = getDb();
      const result = await searchCatalog(db, { productId: paperProductId });
      expect(result.total).toBe(1);
      expect(result.items).toEqual([
        expect.objectContaining({
          id: paperProductId,
          description: "Papel para impressoras a laser e jato de tinta.",
          attributes: { gramatura: 75 },
          eligibleOffers: [
            expect.objectContaining({
              supplierOrganizationId: brSupplierId,
              referencePriceCents: 2500,
            }),
          ],
        }),
      ]);
      const unknown = await searchCatalog(db, {
        productId: crypto.randomUUID(),
      });
      expect(unknown.items).toEqual([]);
    });

    it("filters eligible suppliers by UF and CEP coverage", async () => {
      const db = getDb();

      // RS buyer (via CEP 90450-000) sees RS-only supplier for the vet product
      const rsResult = await searchCatalog(db, {
        ean: "7899990001234",
        cep: "90450-000",
      });
      expect(rsResult.appliedLocation.state).toBe("RS");
      expect(rsResult.items).toHaveLength(1);
      expect(rsResult.items[0].eligibleSupplierCount).toBe(1);

      // SP buyer does NOT see RS-only supplier
      const spResult = await searchCatalog(db, {
        ean: "7899990001234",
        state: "SP",
      });
      expect(spResult.items).toHaveLength(0);

      // SP buyer DOES see BRASIL supplier with normalized unit price (2500 / 500 = 5 cents/UN)
      const spPaper = await searchCatalog(db, {
        ean: "7899990005678",
        state: "SP",
      });
      expect(spPaper.items).toHaveLength(1);
      expect(spPaper.items[0].eligibleOffers[0].normalizedUnitPriceCents).toBe(
        5,
      );
    });

    it("filters city coverage strictly when a city is known and preserves UF-only matching", async () => {
      const db = getDb();
      await db.insert(supplierCoverageAreas).values({
        organizationId: rsSupplierId,
        type: "CITY",
        state: "SP",
        city: "São Paulo",
      });

      const location = { ean: "7899990001234", state: "SP" };
      const matching = await searchCatalog(db, {
        ...location,
        city: "Sao Paulo",
      });
      const nonMatching = await searchCatalog(db, {
        ...location,
        city: "Campinas",
      });
      const stateOnly = await searchCatalog(db, location);
      expect(matching.items[0].eligibleOffers[0].supplierOrganizationId).toBe(
        rsSupplierId,
      );
      expect(nonMatching.items).toHaveLength(0);
      expect(stateOnly.items[0].eligibleOffers[0].supplierOrganizationId).toBe(
        rsSupplierId,
      );
    });

    it("treats LIKE wildcards literally in names, brands and aliases", async () => {
      const db = getDb();
      const [aliasMatch, aliasMiss] = await db
        .insert(canonicalProducts)
        .values([
          { name: "Oferta literal", categoryId: officeCatId },
          { name: "Oferta diferente", categoryId: officeCatId },
        ])
        .returning({ id: canonicalProducts.id });
      await db.insert(productAliases).values([
        { productId: aliasMatch.id, alias: "Oferta Z842%71" },
        { productId: aliasMiss.id, alias: "Oferta Z84271" },
      ]);
      await db.insert(canonicalProducts).values([
        { name: "Solução Z842%71", categoryId: officeCatId },
        { name: "Solução Z84271", categoryId: officeCatId },
        {
          name: "Marca literal",
          brand: "Marca Z842%71",
          categoryId: officeCatId,
        },
        {
          name: "Marca diferente",
          brand: "Marca Z84271",
          categoryId: officeCatId,
        },
        { name: "Detergente qx_yz", categoryId: officeCatId },
        { name: "Detergente qxayz", categoryId: officeCatId },
      ]);

      const percent = await searchCatalog(db, {
        q: "2%",
        categoryId: officeCatId,
      });
      expect(percent.items.map((item) => item.name).sort()).toEqual([
        "Marca literal",
        "Oferta literal",
        "Solução Z842%71",
      ]);
      const underscore = await searchCatalog(db, {
        q: "qx_yz",
        categoryId: officeCatId,
      });
      expect(underscore.items.map((item) => item.name)).toEqual([
        "Detergente qx_yz",
      ]);
    });

    it("imports valid CSV rows into Postgres and reports invalid rows cleanly", async () => {
      const db = getDb();
      const [officeCat] = await db
        .select({ slug: categories.slug })
        .from(categories)
        .where(eq(categories.id, officeCatId));

      const csv = [
        "sku,product_name,brand,category_slug,gtin_ean,base_unit,pack_unit,pack_quantity,price_mode,reference_price,min_order_quantity,tiers",
        `CSV-NEW-1,Caneta Gel Preta CSV,Escrita,${officeCat.slug},7899990009999,UN,CX,12,PUBLIC_PRICE,36.00,1,"1-4:36.00|5+:30.00"`,
        `CSV-BAD-1,Produto Invalido,Marca,categoria-inexistente,,UN,UN,1,PUBLIC_PRICE,10.00,1,`,
      ].join("\n");

      const dry = await importOffersFromCsv(db, {
        supplierOrganizationId: brSupplierId,
        csv,
        dryRun: true,
      });
      expect(dry.dryRun).toBe(true);
      expect(dry.validRows).toBe(1);
      expect(dry.errorRows).toBe(1);
      expect(dry.importedRows).toBe(0);

      const committed = await importOffersFromCsv(db, {
        supplierOrganizationId: brSupplierId,
        csv,
        dryRun: false,
      });
      expect(committed.importedRows).toBe(1);
      expect(committed.createdProducts).toBe(1);
      expect(committed.upsertedOffers).toBe(1);
      expect(committed.errorRows).toBe(1);

      const found = await searchCatalog(db, { ean: "7899990009999" });
      expect(found.items).toHaveLength(1);
      expect(found.items[0].eligibleOffers[0].normalizedUnitPriceCents).toBe(
        300,
      );
      expect(found.items[0].eligibleOffers[0].tiers).toHaveLength(2);
    });

    it("reports the matched base unit and preserves or clears existing tiers according to the CSV header", async () => {
      const db = getDb();
      const [category] = await db
        .select({ slug: categories.slug })
        .from(categories)
        .where(eq(categories.id, childRestrictedCatId));
      const supplierOrganizationId = rsSupplierId;
      const ean = "7899990004444";
      const initial = await importOffersFromCsv(db, {
        supplierOrganizationId,
        csv: [
          "product_name,category_slug,gtin_ean,base_unit,pack_unit,pack_quantity,price_mode,reference_price,tiers",
          `Solução Teste,${category.slug},${ean},ML,FR,100,PUBLIC_PRICE,30,1-9:30|10+:25`,
        ].join("\n"),
      });
      expect(initial.importedRows).toBe(1);

      const header =
        "gtin_ean,pack_unit,pack_quantity,price_mode,reference_price";
      const row = `${ean},FR,100,PUBLIC_PRICE,35`;
      const withoutTiers = `${header}\n${row}`;
      const dry = await importOffersFromCsv(db, {
        supplierOrganizationId,
        csv: withoutTiers,
        dryRun: true,
      });
      const imported = await importOffersFromCsv(db, {
        supplierOrganizationId,
        csv: withoutTiers,
      });
      expect(dry.rows[0]).toMatchObject({
        status: "valid",
        packLabel: "fr c/ 100 ml",
        normalizedUnitPriceCents: 35,
      });
      expect(imported.rows[0]).toMatchObject({
        status: "imported",
        packLabel: "fr c/ 100 ml",
        normalizedUnitPriceCents: 35,
      });
      const preserved = await searchCatalog(db, { ean });
      expect(
        preserved.items[0].eligibleOffers[0].tiers.map(
          (tier) => tier.unitPriceCents,
        ),
      ).toEqual([3000, 2500]);

      const omitted = await importOffersFromCsv(db, {
        supplierOrganizationId,
        csv: `${header},faixas\n${row}`,
      });
      expect(omitted.importedRows).toBe(1);
      const stillPreserved = await searchCatalog(db, { ean });
      expect(
        stillPreserved.items[0].eligibleOffers[0].tiers.map(
          (tier) => tier.unitPriceCents,
        ),
      ).toEqual([3000, 2500]);

      const cleared = await importOffersFromCsv(db, {
        supplierOrganizationId,
        csv: `${header},faixas\n${row},`,
      });
      expect(cleared.importedRows).toBe(1);
      const found = await searchCatalog(db, { ean });
      expect(found.items[0].eligibleOffers[0].tiers).toEqual([]);
    });

    it("creates active offers but does not reactivate an inactive offer during CSV import", async () => {
      const db = getDb();
      const ean = "7899990005678";
      const header =
        "sku,gtin_ean,pack_unit,pack_quantity,price_mode,reference_price";
      const initial = await importOffersFromCsv(db, {
        supplierOrganizationId: brSupplierId,
        csv: `${header}\nCSV-A4,${ean},CX,100,PUBLIC_PRICE,25`,
      });
      expect(initial.importedRows).toBe(1);
      const [offer] = await db
        .select()
        .from(supplierOffers)
        .where(eq(supplierOffers.sku, "CSV-A4"));
      expect(offer.isActive).toBe(true);

      await db
        .update(supplierOffers)
        .set({ isActive: false })
        .where(eq(supplierOffers.id, offer.id));
      const updated = await importOffersFromCsv(db, {
        supplierOrganizationId: brSupplierId,
        csv: `${header}\nCSV-A4-UPDATED,${ean},CX,100,PUBLIC_PRICE,28`,
      });
      expect(updated.importedRows).toBe(1);
      const [stored] = await db
        .select()
        .from(supplierOffers)
        .where(eq(supplierOffers.id, offer.id));
      expect(stored).toMatchObject({
        sku: "CSV-A4-UPDATED",
        referencePriceCents: 2800,
        isActive: false,
      });
    });

    it("reports the existing product's base unit even when the CSV row is invalid", async () => {
      const supplierOrganizationId = rsSupplierId;
      const csv = [
        "gtin_ean,pack_unit,pack_quantity,price_mode,reference_price",
        "7899990001234,FR,10,PUBLIC_PRICE,21474836.48",
      ].join("\n");
      for (const dryRun of [true, false]) {
        const report = await importOffersFromCsv(getDb(), {
          supplierOrganizationId,
          csv,
          dryRun,
        });
        expect(report).toMatchObject({
          validRows: 0,
          importedRows: 0,
          errorRows: 1,
        });
        expect(report.rows[0]).toMatchObject({
          status: "error",
          packLabel: "fr c/ 10 ml",
        });
        expect(report.rows[0].errors).toContain(
          "reference_price excede o máximo de R$ 21.474.836,47.",
        );
      }
    });

    it("reports overflowing reference and tier prices as row errors during dry run", async () => {
      const report = await importOffersFromCsv(getDb(), {
        supplierOrganizationId: brSupplierId,
        dryRun: true,
        csv: [
          "product_name,price_mode,reference_price,tiers",
          "Preço excessivo,PUBLIC_PRICE,21474836.48,",
          "Faixa excessiva,PUBLIC_PRICE,25,1+:21474836.48",
        ].join("\n"),
      });
      expect(report).toMatchObject({
        validRows: 0,
        errorRows: 2,
        importedRows: 0,
      });
      expect(report.rows[0].errors).toContain(
        "reference_price excede o máximo de R$ 21.474.836,47.",
      );
      expect(report.rows[1].errors).toContain(
        'Preço da faixa "1+:21474836.48" excede o máximo de R$ 21.474.836,47.',
      );
    });

    it("filters by min/max price across reference price and quantity tiers, handles ON_QUOTE, and combines with UF/CEP", async () => {
      const db = getDb();

      // Paper product has PUBLIC_PRICE offer from brSupplier (BRASIL):
      // referencePriceCents = 2500, tiers: 1-9 => 2500, 10+ => 2200.
      // Vet product has ON_QUOTE offer from rsSupplier (RS + SP/São Paulo).

      // Matches via quantity tier (2200 <= 2300) even though referencePriceCents is 2500
      const tierMatch = await searchCatalog(db, {
        ean: "7899990005678",
        minPriceCents: 2100,
        maxPriceCents: 2300,
      });
      expect(tierMatch.items).toHaveLength(1);
      expect(tierMatch.items[0].eligibleOffers).toHaveLength(1);

      // Out of bounds (both 2500 and 2200 are < 2600)
      const aboveMax = await searchCatalog(db, {
        ean: "7899990005678",
        minPriceCents: 2600,
      });
      expect(aboveMax.items).toHaveLength(0);

      // Out of bounds (both 2500 and 2200 are > 2000)
      const belowMin = await searchCatalog(db, {
        ean: "7899990005678",
        maxPriceCents: 2000,
      });
      expect(belowMin.items).toHaveLength(0);

      // ON_QUOTE product is hidden by default when a price range is active
      const onQuoteHidden = await searchCatalog(db, {
        ean: "7899990001234",
        cep: "90450-000",
        minPriceCents: 100,
        maxPriceCents: 50000,
      });
      expect(onQuoteHidden.items).toHaveLength(0);

      // ON_QUOTE product is included when includeOnQuote is true, still respecting CEP coverage
      const onQuoteIncludedRs = await searchCatalog(db, {
        ean: "7899990001234",
        cep: "90450-000",
        minPriceCents: 100,
        maxPriceCents: 50000,
        includeOnQuote: true,
      });
      expect(onQuoteIncludedRs.items).toHaveLength(1);
      expect(onQuoteIncludedRs.items[0].eligibleOffers[0].priceMode).toBe(
        "ON_QUOTE",
      );

      // Same ON_QUOTE product in RJ (outside rsSupplier coverage) stays excluded even with includeOnQuote: true
      const onQuoteIncludedRj = await searchCatalog(db, {
        ean: "7899990001234",
        state: "RJ",
        minPriceCents: 100,
        maxPriceCents: 50000,
        includeOnQuote: true,
      });
      expect(onQuoteIncludedRj.items).toHaveLength(0);

      // Add a cheaper RS-only offer to paperProduct to verify coverage + price apply to the SAME offer
      await createOffer(db, {
        supplierOrganizationId: rsSupplierId,
        productId: paperProductId,
        sku: `RS-A4-CHEAP-${Date.now().toString(36)}`,
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 1500,
        packUnit: "RESMA",
        packQuantity: 500,
        minOrderQuantity: 1,
        isActive: true,
        tiers: [],
      });

      // In RS with max 1800: matches rsSupplier's 1500 offer (and hides brSupplier's 2500/2200 offer)
      const rsCheap = await searchCatalog(db, {
        ean: "7899990005678",
        cep: "90450-000",
        maxPriceCents: 1800,
      });
      expect(rsCheap.items).toHaveLength(1);
      expect(rsCheap.items[0].eligibleOffers).toHaveLength(1);
      expect(rsCheap.items[0].eligibleOffers[0].supplierOrganizationId).toBe(
        rsSupplierId,
      );

      // In RJ with max 1800: brSupplier covers RJ but costs 2200+; rsSupplier costs 1500 but does not cover RJ => 0 results
      const rjCheap = await searchCatalog(db, {
        ean: "7899990005678",
        state: "RJ",
        maxPriceCents: 1800,
      });
      expect(rjCheap.items).toHaveLength(0);

      // Offer whose matching tier is strictly below minOrderQuantity must not match the price filter
      const [moqProduct] = await db
        .insert(canonicalProducts)
        .values({
          name: "Produto MOQ Faixa",
          gtinEan: "7899990007777",
          categoryId: officeCatId,
        })
        .returning({ id: canonicalProducts.id });
      await createOffer(db, {
        supplierOrganizationId: brSupplierId,
        productId: moqProduct.id,
        sku: `MOQ-TIER-${Date.now().toString(36)}`,
        priceMode: "PUBLIC_PRICE",
        referencePriceCents: 5000,
        packUnit: "UN",
        packQuantity: 1,
        minOrderQuantity: 10,
        isActive: true,
        tiers: [
          { minQuantity: 1, maxQuantity: 5, unitPriceCents: 1200 },
          { minQuantity: 10, maxQuantity: null, unitPriceCents: 4000 },
        ],
      });

      const unreachableTier = await searchCatalog(db, {
        ean: "7899990007777",
        maxPriceCents: 1500,
      });
      expect(unreachableTier.items).toHaveLength(0);

      const reachableTier = await searchCatalog(db, {
        ean: "7899990007777",
        minPriceCents: 3500,
        maxPriceCents: 4500,
      });
      expect(reachableTier.items).toHaveLength(1);
    });

    it("paginates deterministically without duplicates or gaps when product names tie", async () => {
      const db = getDb();
      const tiedName = `EmpateDeterministic${Date.now().toString(36)}`;
      const inserted = await db
        .insert(canonicalProducts)
        .values([
          { name: tiedName, categoryId: officeCatId },
          { name: tiedName, categoryId: officeCatId },
          { name: tiedName, categoryId: officeCatId },
        ])
        .returning({ id: canonicalProducts.id });

      const expectedIds = inserted.map((p) => p.id).sort();
      const page1 = await searchCatalog(db, {
        q: tiedName,
        categoryId: officeCatId,
        limit: 2,
        offset: 0,
      });
      const page2 = await searchCatalog(db, {
        q: tiedName,
        categoryId: officeCatId,
        limit: 2,
        offset: 2,
      });

      const combinedIds = [...page1.items, ...page2.items].map((i) => i.id);
      expect(combinedIds).toEqual(expectedIds);
    });

    it("uses the 0002 GIN index for product full-text search while matching category names via OR", async () => {
      const db = getDb();
      const { productTsvExpr, tsqExpr } = productTextSearch("seringa");
      const planLines = await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL enable_seqscan = off`);
        const explainRows = await tx.execute<{ "QUERY PLAN": string }>(
          sql`EXPLAIN SELECT id FROM ${canonicalProducts} WHERE ${productTsvExpr} @@ ${tsqExpr}`,
        );
        return explainRows.map((row) => row["QUERY PLAN"]).join("\n");
      });
      expect(planLines).toContain("canonical_products_search_tsv_idx");

      const categoryOnlyName = `Categoria Exclusiva Ortopedia ${Date.now().toString(36)}`;
      const uniqueCat = await createCategory(db, {
        segmentId: vetSegmentId,
        slug: `cat-ortopedia-${Date.now().toString(36)}`,
        name: categoryOnlyName,
        restrictionLevel: "NONE",
        requiredBuyerDocTypes: [],
        attributeSchema: {},
      });
      const product = await createProduct(db, {
        categoryId: uniqueCat.id,
        name: "Tala Moldável 15cm",
        baseUnit: "UN",
        attributes: {},
        restricted: false,
        requiredBuyerDocTypes: [],
        aliases: [],
      });

      const result = await searchCatalog(db, {
        q: "Ortopedia",
        categoryId: uniqueCat.id,
      });
      expect(result.items.map((item) => item.id)).toContain(product.id);

      const combined = await searchCatalog(db, {
        q: "Tala Ortopedia",
        categoryId: uniqueCat.id,
      });
      expect(combined.items.map((item) => item.id)).toContain(product.id);
    });
  },
);

describe("price filter helpers", () => {
  it("parses Brazilian and decimal currency strings into integer cents", () => {
    expect(parsePriceReaisToCents("25")).toBe(2500);
    expect(parsePriceReaisToCents("25,50")).toBe(2550);
    expect(parsePriceReaisToCents("1.000")).toBe(100000);
    expect(parsePriceReaisToCents("R$ 10.000")).toBe(1000000);
    expect(parsePriceReaisToCents("1.250.000")).toBe(125000000);
    expect(parsePriceReaisToCents("R$ 1.250,75")).toBe(125075);
    expect(parsePriceReaisToCents("19.99")).toBe(1999);
    expect(parsePriceReaisToCents("1.2345")).toBeUndefined();
    expect(parsePriceReaisToCents("")).toBeUndefined();
    expect(parsePriceReaisToCents("-10")).toBeUndefined();
    expect(parsePriceReaisToCents("abc")).toBeUndefined();
  });

  it("evaluates PUBLIC_PRICE tiers and ON_QUOTE offers accurately", () => {
    expect(
      offerMatchesPriceFilter(
        {
          priceMode: "PUBLIC_PRICE",
          referencePriceCents: 3000,
          tiers: [{ unitPriceCents: 2200 }],
        },
        { minPriceCents: 2000, maxPriceCents: 2500 },
      ),
    ).toBe(true);
    expect(
      offerMatchesPriceFilter(
        {
          priceMode: "PUBLIC_PRICE",
          referencePriceCents: 5000,
          minOrderQuantity: 10,
          tiers: [
            { unitPriceCents: 1200, maxQuantity: 5 },
            { unitPriceCents: 4000, maxQuantity: null },
          ],
        },
        { maxPriceCents: 1500 },
      ),
    ).toBe(false);
    expect(
      offerMatchesPriceFilter(
        { priceMode: "ON_QUOTE", referencePriceCents: null, tiers: [] },
        { minPriceCents: 1000, includeOnQuote: false },
      ),
    ).toBe(false);
    expect(
      offerMatchesPriceFilter(
        { priceMode: "ON_QUOTE", referencePriceCents: null, tiers: [] },
        { minPriceCents: 1000, includeOnQuote: true },
      ),
    ).toBe(true);
  });
});
