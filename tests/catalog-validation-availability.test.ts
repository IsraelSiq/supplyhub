import { desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { PATCH as patchCategory } from "@/app/api/categories/[id]/route";
import {
  GET as getOfferAvailability,
  PATCH as patchOfferAvailability,
} from "@/app/api/offers/[id]/availability/route";
import { PATCH as patchOffer } from "@/app/api/offers/[id]/route";
import { POST as importOffers } from "@/app/api/offers/import/route";
import { POST as postOffer } from "@/app/api/offers/route";
import { PATCH as patchProduct } from "@/app/api/products/[id]/route";
import { POST as postProduct } from "@/app/api/products/route";
import { getDb } from "@/db";
import {
  auditLogs,
  canonicalProducts,
  categories,
  segments,
  supplierCoverageAreas,
  supplierOfferAvailabilityHistory,
  supplierOffers,
} from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { searchCatalog } from "@/modules/catalog";
import { sendInput } from "@/modules/rfq/input";
import { previewSuppliers } from "@/modules/rfq/matching";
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
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

function as(token: string | undefined) {
  cookie.value = token;
}

describe.skipIf(!managementUrl)(
  "Validação de attribute_schema (#28) e disponibilidade por oferta (#57)",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let admin: Awaited<ReturnType<typeof registerCompany>>;
    let supplierA: Awaited<ReturnType<typeof registerCompany>>;
    let supplierB: Awaited<ReturnType<typeof registerCompany>>;
    let supplierAViewer: Awaited<ReturnType<typeof addMember>>;
    let buyer: Awaited<ReturnType<typeof registerCompany>>;
    let vetCategoryId = "";
    let officeCategoryId = "";

    beforeAll(async () => {
      drop = await createTestDatabase("supplyhub_cat_val_avail");
      admin = await registerCompany(10101010, "HYBRID");
      await promoteToPlatformAdmin(admin.userId);
      supplierA = await registerCompany(20202020, "SUPPLIER");
      supplierB = await registerCompany(30303030, "SUPPLIER");
      supplierAViewer = await addMember(
        supplierA.organizationId,
        "VIEWER",
        "viewer-a@example.test",
      );
      buyer = await registerCompany(40404040, "BUYER");

      const db = getDb();
      await db.execute(
        sql`UPDATE organizations SET status = 'ACTIVE' WHERE id IN (${supplierA.organizationId}, ${supplierB.organizationId}, ${buyer.organizationId})`,
      );
      const [vetSeg] = await db
        .insert(segments)
        .values({ slug: "saude-animal-test", name: "Saúde Animal" })
        .returning({ id: segments.id });
      const [officeSeg] = await db
        .insert(segments)
        .values({ slug: "escritorio-test", name: "Escritório" })
        .returning({ id: segments.id });

      const [vetCat] = await db
        .insert(categories)
        .values({
          segmentId: vetSeg.id,
          slug: "antimicrobianos-test",
          name: "Antimicrobianos",
          attributeSchema: {
            principio_ativo: {
              label: "Princípio ativo",
              type: "text",
              required: true,
            },
            dosagem_mg: {
              label: "Dosagem",
              type: "number",
              unit: "mg",
              required: true,
            },
            controlado: {
              label: "Controlado",
              type: "boolean",
              required: true,
            },
            especie: {
              label: "Espécie",
              type: "select",
              options: ["Cães", "Gatos", "Bovinos"],
              required: true,
            },
          },
        })
        .returning({ id: categories.id });
      vetCategoryId = vetCat.id;

      const [officeCat] = await db
        .insert(categories)
        .values({
          segmentId: officeSeg.id,
          slug: "papeis-test",
          name: "Papéis",
          attributeSchema: {
            formato: {
              label: "Formato",
              type: "select",
              options: ["A4", "A3"],
              required: true,
            },
            gramatura: { label: "Gramatura", type: "number", unit: "g/m²" },
          },
        })
        .returning({ id: categories.id });
      officeCategoryId = officeCat.id;

      await db.insert(supplierCoverageAreas).values([
        { organizationId: supplierA.organizationId, type: "BRASIL" },
        { organizationId: supplierB.organizationId, type: "BRASIL" },
      ]);
    });

    afterAll(async () => {
      await drop?.();
    });

    it("enforces required attributes and types across multiple categories and rejects unauthorized tenants", async () => {
      // Buyer cannot create products
      as(buyer.token);
      const denied = await postProduct(
        request("POST", "/api/products", {
          categoryId: vetCategoryId,
          name: "Produto proibido",
        }),
      );
      expect(denied.status).toBe(403);

      // Supplier viewer cannot create products
      as(supplierAViewer.token);
      const deniedViewer = await postProduct(
        request("POST", "/api/products", {
          categoryId: vetCategoryId,
          name: "Produto viewer",
        }),
      );
      expect(deniedViewer.status).toBe(403);

      // Missing required attributes return readable per-field errors
      as(supplierA.token);
      const missingRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: vetCategoryId,
          name: "Amoxicilina 250mg",
          attributes: { principio_ativo: "Amoxicilina" },
        }),
      );
      expect(missingRes.status).toBe(400);
      const missingBody = await missingRes.json();
      expect(missingBody.error.code).toBe("INVALID_ATTRIBUTES");
      expect(
        missingBody.error.details
          .map((d: { field: string; code: string }) => [d.field, d.code])
          .sort(),
      ).toEqual([
        ["controlado", "REQUIRED"],
        ["dosagem_mg", "REQUIRED"],
        ["especie", "REQUIRED"],
      ]);

      // Invalid type and invalid select option
      const invalidRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: vetCategoryId,
          name: "Amoxicilina inválida",
          attributes: {
            principio_ativo: "Amoxicilina",
            dosagem_mg: "250",
            controlado: "sim",
            especie: "Equinos",
          },
        }),
      );
      expect(invalidRes.status).toBe(400);

      // Valid product in category 1 (Vet)
      const validVetRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: vetCategoryId,
          name: "Amoxicilina 250mg",
          baseUnit: "UN",
          attributes: {
            principio_ativo: "Amoxicilina",
            dosagem_mg: 250,
            controlado: false,
            especie: "Cães",
          },
        }),
      );
      expect(validVetRes.status).toBe(201);

      // Valid product in category 2 (Office) without Vet fields
      const validOfficeRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: officeCategoryId,
          name: "Papel Sulfite A4",
          baseUnit: "UN",
          attributes: {
            formato: "A4",
            gramatura: 75,
          },
        }),
      );
      expect(validOfficeRes.status).toBe(201);
    });

    it("flags incompatible pre-existing products on schema update without corrupting them and blocks active offer publication until fixed", async () => {
      as(supplierA.token);
      const createRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: officeCategoryId,
          name: "Papel Reciclado A4",
          baseUnit: "UN",
          attributes: { formato: "A4" },
        }),
      );
      expect(createRes.status).toBe(201);
      const { product } = await createRes.json();

      // Non-admin cannot update category schema
      as(supplierA.token);
      const forbiddenCat = await patchCategory(
        request("PATCH", `/api/categories/${officeCategoryId}`, {
          attributeSchema: {
            formato: {
              label: "Formato",
              type: "select",
              options: ["A4", "A3"],
              required: true,
            },
            gramatura: {
              label: "Gramatura",
              type: "number",
              unit: "g/m²",
              required: true,
            },
          },
        }),
        params(officeCategoryId),
      );
      expect(forbiddenCat.status).toBe(403);

      // Admin adds required field `gramatura` to office category
      as(admin.token);
      const updatedCatRes = await patchCategory(
        request("PATCH", `/api/categories/${officeCategoryId}`, {
          attributeSchema: {
            formato: {
              label: "Formato",
              type: "select",
              options: ["A4", "A3"],
              required: true,
            },
            gramatura: {
              label: "Gramatura",
              type: "number",
              unit: "g/m²",
              required: true,
            },
          },
        }),
        params(officeCategoryId),
      );
      expect(updatedCatRes.status).toBe(200);
      const updatedCatBody = await updatedCatRes.json();
      expect(
        updatedCatBody.category.incompatibleProductCount,
      ).toBeGreaterThanOrEqual(1);
      expect(updatedCatBody.category.incompatibleProductIds).toContain(
        product.id,
      );

      // Pre-existing product attributes are preserved (not corrupted) and flagged
      const [dbProd] = await getDb()
        .select()
        .from(canonicalProducts)
        .where(eq(canonicalProducts.id, product.id));
      expect(dbProd.attributes).toEqual({ formato: "A4" });
      expect(dbProd.attributeSchemaIssues).toEqual([
        expect.objectContaining({ field: "gramatura", code: "REQUIRED" }),
      ]);

      // Audit event recorded
      const [auditRow] = await getDb()
        .select()
        .from(auditLogs)
        .where(
          eq(auditLogs.action, "catalog.category.attribute_schema_updated"),
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);
      expect(auditRow).toBeDefined();
      expect(auditRow.entityId).toBe(officeCategoryId);

      // Publishing an active offer for the incompatible product is blocked
      as(supplierA.token);
      const blockedOfferRes = await postOffer(
        request("POST", "/api/offers", {
          supplierOrganizationId: supplierA.organizationId,
          productId: product.id,
          priceMode: "ON_QUOTE",
          isActive: true,
        }),
      );
      expect(blockedOfferRes.status).toBe(400);
      const blockedOfferBody = await blockedOfferRes.json();
      expect(blockedOfferBody.error.code).toBe("INVALID_ATTRIBUTES");

      // Admin fixes the product attributes -> clears issues and allows offer publication
      as(admin.token);
      const fixedProdRes = await patchProduct(
        request("PATCH", `/api/products/${product.id}`, {
          attributes: { formato: "A4", gramatura: 90 },
        }),
        params(product.id),
      );
      expect(fixedProdRes.status).toBe(200);
      const fixedProdBody = await fixedProdRes.json();
      expect(fixedProdBody.product.hasIncompatibleAttributes).toBe(false);

      as(supplierA.token);
      const allowedOfferRes = await postOffer(
        request("POST", "/api/offers", {
          supplierOrganizationId: supplierA.organizationId,
          productId: product.id,
          priceMode: "ON_QUOTE",
          isActive: true,
        }),
      );
      expect(allowedOfferRes.status).toBe(201);
    });

    it("validates category attributes and imports availability in CSV import", async () => {
      as(supplierA.token);
      const csv = [
        "sku,product_name,category_slug,base_unit,pack_unit,pack_quantity,price_mode,reference_price,attr_formato,attr_gramatura,availability_status,availability_quantity",
        "CSV-BAD,Papel Sem Gramatura,papeis-test,UN,CX,500,PUBLIC_PRICE,29.90,A4,,AVAILABLE,10",
        "CSV-OK,Papel Completo A3,papeis-test,UN,CX,500,PUBLIC_PRICE,39.90,A3,120,LIMITED,15",
      ].join("\n");

      const res = await importOffers(
        request("POST", "/api/offers/import", {
          supplierOrganizationId: supplierA.organizationId,
          csv,
          dryRun: false,
        }),
      );
      expect(res.status).toBe(200);
      const { report } = await res.json();
      expect(report.errorRows).toBe(1);
      expect(report.importedRows).toBe(1);
      expect(report.rows[0].errors[0]).toContain("Gramatura");

      const [importedOffer] = await getDb()
        .select()
        .from(supplierOffers)
        .where(eq(supplierOffers.sku, "CSV-OK"));
      expect(importedOffer).toBeDefined();
      expect(importedOffer.availabilityStatus).toBe("LIMITED");
      expect(importedOffer.availabilityQuantity).toBe(15);
      expect(importedOffer.availabilitySource).toBe("CSV_IMPORT");
      expect(importedOffer.availabilityUpdatedAt).not.toBeNull();
    });

    it("tracks offer availability with history, audit, cross-tenant isolation, 7-day staleness, and non-guaranteed RFQ matching", async () => {
      as(supplierA.token);
      const prodRes = await postProduct(
        request("POST", "/api/products", {
          categoryId: officeCategoryId,
          name: "Papel Fotográfico A4",
          baseUnit: "UN",
          attributes: { formato: "A4", gramatura: 180 },
        }),
      );
      expect(prodRes.status).toBe(201);
      const { product } = await prodRes.json();

      const offerRes = await postOffer(
        request("POST", "/api/offers", {
          supplierOrganizationId: supplierA.organizationId,
          productId: product.id,
          priceMode: "PUBLIC_PRICE",
          referencePriceCents: 4500,
          packUnit: "CX",
          packQuantity: 50,
        }),
      );
      expect(offerRes.status).toBe(201);
      const { offer } = await offerRes.json();
      expect(offer.availability.effectiveStatus).toBe("UNKNOWN");
      expect(offer.availability.quantity).toBeNull();

      // Another supplier cannot update or read supplierA's offer availability
      as(supplierB.token);
      const crossUpdate = await patchOfferAvailability(
        request("PATCH", `/api/offers/${offer.id}/availability`, {
          status: "AVAILABLE",
          quantity: 100,
        }),
        params(offer.id),
      );
      expect(crossUpdate.status).toBe(404);

      const crossHistory = await getOfferAvailability(
        request("GET", `/api/offers/${offer.id}/availability`),
        params(offer.id),
      );
      expect(crossHistory.status).toBe(404);

      // Viewer in supplierA cannot update availability (403)
      as(supplierAViewer.token);
      const viewerUpdate = await patchOfferAvailability(
        request("PATCH", `/api/offers/${offer.id}/availability`, {
          status: "AVAILABLE",
          quantity: 100,
        }),
        params(offer.id),
      );
      expect(viewerUpdate.status).toBe(403);

      // Buyer cannot update availability (403)
      as(buyer.token);
      const buyerUpdate = await patchOfferAvailability(
        request("PATCH", `/api/offers/${offer.id}/availability`, {
          status: "AVAILABLE",
          quantity: 100,
        }),
        params(offer.id),
      );
      expect(buyerUpdate.status).toBe(403);

      // SupplierA updates availability -> history + audit recorded
      as(supplierA.token);
      const updateRes = await patchOfferAvailability(
        request("PATCH", `/api/offers/${offer.id}/availability`, {
          status: "AVAILABLE",
          quantity: 80,
          note: "Conferido no galpão",
        }),
        params(offer.id),
      );
      expect(updateRes.status).toBe(200);
      const updateBody = await updateRes.json();
      expect(updateBody.offer.availability.effectiveStatus).toBe("AVAILABLE");
      expect(updateBody.offer.availability.quantity).toBe(80);
      expect(updateBody.offer.availability.source).toBe("MANUAL");
      expect(updateBody.offer.availability.isStale).toBe(false);

      // History endpoint returns the entry
      const historyRes = await getOfferAvailability(
        request("GET", `/api/offers/${offer.id}/availability`),
        params(offer.id),
      );
      expect(historyRes.status).toBe(200);
      const historyBody = await historyRes.json();
      expect(historyBody.history).toHaveLength(1);
      expect(historyBody.history[0]).toMatchObject({
        previousStatus: "UNKNOWN",
        status: "AVAILABLE",
        quantity: 80,
        source: "MANUAL",
        note: "Conferido no galpão",
      });

      // Audit event recorded
      const [availAudit] = await getDb()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, "catalog.offer.availability_updated"))
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);
      expect(availAudit).toBeDefined();
      expect(availAudit.entityId).toBe(offer.id);

      // RFQ matching sees freshAvailable = 1 and availabilityGuaranteed = false
      const basket = sendInput.parse({
        title: "Cotação Papel Foto",
        cep: "01001-000",
        city: "São Paulo",
        deadlineAt: "2099-01-01T00:00:00Z",
        mode: "BROADCAST",
        items: [{ productId: product.id, quantity: 2 }],
      });
      const freshMatch = await previewSuppliers(
        { organizationId: buyer.organizationId, userId: buyer.userId },
        basket,
      );
      const matchedFresh = freshMatch.suppliers.find(
        (s) => s.id === supplierA.organizationId,
      );
      expect(matchedFresh).toMatchObject({
        exact: 1,
        freshAvailable: 1,
        availabilityGuaranteed: false,
      });

      // Backdate availability_updated_at by 8 days -> STALE in search and freshAvailable = 0 in matching
      await getDb()
        .update(supplierOffers)
        .set({
          availabilityUpdatedAt: sql`now() - interval '8 days'`,
        })
        .where(eq(supplierOffers.id, offer.id));

      const searchResult = await searchCatalog(getDb(), {
        productId: product.id,
        onlyEligible: false,
      });
      const searchOffer = searchResult.items[0].eligibleOffers.find(
        (o) => o.offerId === offer.id,
      );
      expect(searchOffer?.availability.effectiveStatus).toBe("STALE");
      expect(searchOffer?.availability.isStale).toBe(true);
      expect(searchOffer?.availability.quantity).toBeNull();
      expect(searchOffer?.availability.freshnessLabel).toContain(
        "Desatualizado",
      );

      const staleMatch = await previewSuppliers(
        { organizationId: buyer.organizationId, userId: buyer.userId },
        basket,
      );
      const matchedStale = staleMatch.suppliers.find(
        (s) => s.id === supplierA.organizationId,
      );
      expect(matchedStale).toMatchObject({
        exact: 1,
        freshAvailable: 0,
        availabilityGuaranteed: false,
      });

      // Supplier can still deactivate an offer cleanly
      const deactivateRes = await patchOffer(
        request("PATCH", `/api/offers/${offer.id}`, { isActive: false }),
        params(offer.id),
      );
      expect(deactivateRes.status).toBe(200);

      // Cross-tenant RLS: Supplier B cannot insert availability history pointing to Supplier A's offer
      await expect(
        withTenant(
          {
            organizationId: supplierB.organizationId,
            userId: supplierB.userId,
          },
          "company:read",
          (tx) =>
            tx.insert(supplierOfferAvailabilityHistory).values({
              offerId: offer.id,
              supplierOrganizationId: supplierB.organizationId,
              actorUserId: supplierB.userId,
              previousStatus: "AVAILABLE",
              status: "UNAVAILABLE",
              previousQuantity: 80,
              quantity: null,
              source: "MANUAL",
              note: "Cross-tenant tamper attempt",
            }),
        ),
      ).rejects.toThrow();

      // Verify history rows exist in DB
      const historyRows = await getDb()
        .select()
        .from(supplierOfferAvailabilityHistory)
        .where(eq(supplierOfferAvailabilityHistory.offerId, offer.id));
      expect(historyRows.length).toBeGreaterThanOrEqual(1);
    });
  },
);
