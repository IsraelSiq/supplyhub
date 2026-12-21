import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as processIngestionRoute } from "@/app/api/ingestion/process/route";
import { POST as reprocessJobRoute } from "@/app/api/offers/import/jobs/[id]/reprocess/route";
import { GET as getJobDetailRoute } from "@/app/api/offers/import/jobs/[id]/route";
import {
  GET as listJobsRoute,
  POST as enqueueJobRoute,
} from "@/app/api/offers/import/jobs/route";
import { DELETE as deleteMappingRoute } from "@/app/api/offers/import/mappings/[id]/route";
import {
  GET as listMappingsRoute,
  POST as saveMappingRoute,
} from "@/app/api/offers/import/mappings/route";
import { POST as previewXlsxRoute } from "@/app/api/offers/import/xlsx/preview/route";
import { GET as downloadTemplateRoute } from "@/app/api/offers/import/xlsx/route";
import { getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  ingestionJobs,
  segments,
  supplierOfferAvailabilityHistory,
  supplierOffers,
} from "@/db/schema";
import {
  buildXlsxBuffer,
  parseXlsxWorkbook,
  processCatalogIngestionBatch,
  XLSX_MIME,
} from "@/modules/ingestion";
import { createStructuredLogger } from "@/modules/observability";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  origin,
  params,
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

function multipartRequest(path: string, formData: FormData) {
  return new Request(origin + path, {
    method: "POST",
    headers: { Origin: origin },
    body: formData,
  });
}

describe.skipIf(!managementUrl)(
  "Pipeline de ingestão assíncrona (#38) e importação XLSX (#36)",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let storageDir = "";
    let supplierA: Awaited<ReturnType<typeof registerCompany>>;
    let supplierB: Awaited<ReturnType<typeof registerCompany>>;
    let supplierAViewer: Awaited<ReturnType<typeof addMember>>;
    let buyer: Awaited<ReturnType<typeof registerCompany>>;
    const workerSecret = "test-ingestion-worker-secret-123456";

    beforeAll(async () => {
      drop = await createTestDatabase("ingestion_xlsx");
      storageDir = await mkdtemp(join(tmpdir(), "supplyhub-ingestion-"));
      vi.stubEnv("STORAGE_LOCAL_DIR", storageDir);
      vi.stubEnv("NOTIFICATIONS_PROCESS_SECRET", workerSecret);
      await resetRateLimitsForTests();

      supplierA = await registerCompany(9101, "SUPPLIER");
      supplierB = await registerCompany(9102, "SUPPLIER");
      supplierAViewer = await addMember(
        supplierA.organizationId,
        "VIEWER",
        "viewer-a@example.com",
      );
      buyer = await registerCompany(9103, "BUYER");

      const db = getDb();
      const [seg] = await db
        .insert(segments)
        .values({ slug: "saude-animal", name: "Saúde Animal" })
        .returning();

      await db.insert(categories).values({
        segmentId: seg.id,
        slug: "medicamentos-vet",
        name: "Medicamentos Veterinários",
        attributeSchema: {
          principio_ativo: {
            type: "text",
            label: "Princípio Ativo",
            required: true,
          },
          volume_ml: {
            type: "number",
            label: "Volume (mL)",
            required: true,
          },
        },
      });
    }, 60_000);

    afterAll(async () => {
      await drop?.();
      if (storageDir) {
        await rm(storageDir, { recursive: true, force: true });
      }
    });

    it("serves a valid downloadable XLSX template", async () => {
      const res = await downloadTemplateRoute(
        request("GET", "/api/offers/import/xlsx"),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(XLSX_MIME);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const parsed = parseXlsxWorkbook(bytes);
      expect(parsed.selectedSheet).toBe("Catalogo");
      expect(parsed.headers).toContain("sku");
    });

    it("manages saved column mappings per supplier and enforces tenant/role isolation", async () => {
      as(supplierA.token);
      const saveRes = await saveMappingRoute(
        request("POST", "/api/offers/import/mappings", {
          supplierOrganizationId: supplierA.organizationId,
          name: "Planilha ERP A",
          sourceType: "XLSX",
          sheetName: "Catalogo",
          columnMap: {
            "Cod Interno": "sku",
            Descricao: "product_name",
            Marca: "brand",
            Categoria: "category_slug",
            Preco: "reference_price",
            Atributos: "attributes",
          },
          isDefault: true,
        }),
      );
      expect(saveRes.status).toBe(201);
      const saved = (await saveRes.json()) as {
        mapping: { id: string; name: string };
      };
      expect(saved.mapping.name).toBe("Planilha ERP A");

      // Supplier B cannot see or delete Supplier A's mappings
      as(supplierB.token);
      const listB = await listMappingsRoute(
        request(
          "GET",
          `/api/offers/import/mappings?supplierOrganizationId=${supplierB.organizationId}`,
        ),
      );
      expect(listB.status).toBe(200);
      const listBJson = (await listB.json()) as { mappings: unknown[] };
      expect(listBJson.mappings).toEqual([]);

      const delB = await deleteMappingRoute(
        request(
          "DELETE",
          `/api/offers/import/mappings/${saved.mapping.id}?supplierOrganizationId=${supplierB.organizationId}`,
        ),
        params(saved.mapping.id),
      );
      expect(delB.status).toBe(404);

      // Buyer & Supplier Viewer are denied
      as(buyer.token);
      const buyerSave = await saveMappingRoute(
        request("POST", "/api/offers/import/mappings", {
          supplierOrganizationId: supplierA.organizationId,
          name: "Buyer",
          sourceType: "XLSX",
          columnMap: { sku: "sku" },
        }),
      );
      expect(buyerSave.status).toBe(403);

      as(supplierAViewer.token);
      const viewerSave = await saveMappingRoute(
        request("POST", "/api/offers/import/mappings", {
          supplierOrganizationId: supplierA.organizationId,
          name: "Viewer",
          sourceType: "XLSX",
          columnMap: { sku: "sku" },
        }),
      );
      expect(viewerSave.status).toBe(403);

      // Supplier A lists and sees its saved mapping
      as(supplierA.token);
      const listA = await listMappingsRoute(
        request(
          "GET",
          `/api/offers/import/mappings?supplierOrganizationId=${supplierA.organizationId}`,
        ),
      );
      expect(listA.status).toBe(200);
      const listAJson = (await listA.json()) as {
        mappings: Array<{ id: string }>;
      };
      expect(listAJson.mappings.map((m) => m.id)).toContain(saved.mapping.id);
    });

    it("previews XLSX with sheet selection, column mapping, and #28 attribute validation without persisting data", async () => {
      const workbook = buildXlsxBuffer([
        {
          name: "Capa",
          rows: [["info"], ["Arquivo de teste"]],
        },
        {
          name: "Itens",
          rows: [
            [
              "Cod Interno",
              "Descricao",
              "Marca",
              "Categoria",
              "Preco",
              "Atributos",
            ],
            [
              "VET-001",
              "Antibiótico Vet 50ml",
              "VetLab",
              "medicamentos-vet",
              "89,90",
              '{"principio_ativo":"Enrofloxacina","volume_ml":50}',
            ],
            [
              "VET-002",
              "Vacina Incompleta",
              "VetLab",
              "medicamentos-vet",
              "45,00",
              '{"principio_ativo":"Antígeno"}',
            ],
            [
              "=CMD|' /C calc'!A0",
              "Linha Maliciosa",
              "VetLab",
              "medicamentos-vet",
              "10,00",
              '{"principio_ativo":"X","volume_ml":10}',
            ],
          ],
        },
      ]);

      const form = new FormData();
      form.append(
        "file",
        new File([new Uint8Array(workbook)], "catalogo.xlsx", {
          type: XLSX_MIME,
        }),
      );
      form.append("supplierOrganizationId", supplierA.organizationId);
      form.append("sheetName", "Itens");
      form.append(
        "columnMap",
        JSON.stringify({
          "Cod Interno": "sku",
          Descricao: "product_name",
          Marca: "brand",
          Categoria: "category_slug",
          Preco: "reference_price",
          Atributos: "attributes",
        }),
      );

      as(supplierA.token);
      const res = await previewXlsxRoute(
        multipartRequest("/api/offers/import/xlsx/preview", form),
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        preview: {
          sheetNames: string[];
          selectedSheet: string;
          summary: { totalRows: number; validRows: number; errorRows: number };
          rows: Array<{ rowNumber: number; status: string; errors: string[] }>;
        };
      };

      expect(data.preview.sheetNames).toEqual(["Capa", "Itens"]);
      expect(data.preview.selectedSheet).toBe("Itens");
      expect(data.preview.summary.totalRows).toBe(3);
      expect(data.preview.summary.validRows).toBe(1);
      expect(data.preview.summary.errorRows).toBe(2);
      expect(data.preview.rows[1].errors.join(" ")).toMatch(/Volume \(mL\)/i);
      expect(data.preview.rows[2].errors.join(" ")).toMatch(/fórmula/i);

      // Verify zero persistence during preview
      const db = getDb();
      expect(await db.select().from(canonicalProducts)).toHaveLength(0);
      expect(await db.select().from(supplierOffers)).toHaveLength(0);
      expect(await db.select().from(ingestionJobs)).toHaveLength(0);
    });

    it("runs async ingestion end-to-end with partial failure, idempotency, reprocess, sanitized logs, and tenant isolation", async () => {
      const workbook = buildXlsxBuffer([
        {
          name: "Catalogo",
          rows: [
            [
              "sku",
              "product_name",
              "brand",
              "category_slug",
              "reference_price",
              "availability_status",
              "availability_quantity",
              "attributes",
            ],
            [
              "SECRET-SKU-OK-1",
              "Antibiótico Premium 100ml",
              "VetLab",
              "medicamentos-vet",
              "120,00",
              "AVAILABLE",
              "25",
              '{"principio_ativo":"Amoxicilina","volume_ml":100}',
            ],
            // Duplicate of row 2 in same batch
            [
              "SECRET-SKU-OK-1",
              "Antibiótico Premium 100ml",
              "VetLab",
              "medicamentos-vet",
              "120,00",
              "AVAILABLE",
              "25",
              '{"principio_ativo":"Amoxicilina","volume_ml":100}',
            ],
            // Invalid row (missing required #28 attribute volume_ml)
            [
              "SECRET-SKU-FIX-3",
              "Anti-inflamatório Vet",
              "VetLab",
              "medicamentos-vet",
              "65,50",
              "AVAILABLE",
              "10",
              '{"principio_ativo":"Meloxicam"}',
            ],
          ],
        },
      ]);

      const makeForm = (allowDuplicate = false) => {
        const form = new FormData();
        form.append(
          "file",
          new File([new Uint8Array(workbook)], "lote-vet.xlsx", {
            type: XLSX_MIME,
          }),
        );
        form.append("supplierOrganizationId", supplierA.organizationId);
        form.append("sheetName", "Catalogo");
        if (allowDuplicate) form.append("allowDuplicate", "true");
        return form;
      };

      as(supplierA.token);
      const enqueue1 = await enqueueJobRoute(
        multipartRequest("/api/offers/import/jobs", makeForm(false)),
      );
      expect(enqueue1.status).toBe(202);
      const job1Body = (await enqueue1.json()) as {
        job: { id: string; status: string; stage: string };
        deduplicated: boolean;
      };
      expect(job1Body.deduplicated).toBe(false);
      expect(job1Body.job.status).toBe("QUEUED");

      // Idempotency: submitting identical payload returns the same job
      const enqueueDup = await enqueueJobRoute(
        multipartRequest("/api/offers/import/jobs", makeForm(false)),
      );
      expect(enqueueDup.status).toBe(200);
      const dupBody = (await enqueueDup.json()) as {
        job: { id: string };
        deduplicated: boolean;
      };
      expect(dupBody.deduplicated).toBe(true);
      expect(dupBody.job.id).toBe(job1Body.job.id);

      // Process via worker with captured logs to verify no sensitive cell data leaks
      const capturedLogs: unknown[] = [];
      const logger = createStructuredLogger({
        component: "test-ingestion-worker",
        sink: (entry) => {
          capturedLogs.push(entry);
        },
      });
      const workerResult = await processCatalogIngestionBatch(getDb(), {
        logger,
      });
      expect(workerResult.results).toHaveLength(1);
      expect(workerResult.results[0].status).toBe("SENT");

      const serializedLogs = JSON.stringify(capturedLogs);
      expect(serializedLogs).not.toContain("SECRET-SKU-OK-1");
      expect(serializedLogs).not.toContain("Antibiótico Premium");
      expect(serializedLogs).not.toContain("Meloxicam");

      // Inspect job detail: PARTIAL_FAILURE with 1 published, 1 duplicate, 1 error
      as(supplierA.token);
      const detailRes = await getJobDetailRoute(
        request(
          "GET",
          `/api/offers/import/jobs/${job1Body.job.id}?supplierOrganizationId=${supplierA.organizationId}`,
        ),
        params(job1Body.job.id),
      );
      expect(detailRes.status).toBe(200);
      const detail = (await detailRes.json()) as {
        job: {
          status: string;
          stage: string;
          stageHistory: Array<{ stage: string }>;
          totalRows: number;
          publishedRows: number;
          duplicateRows: number;
          errorRows: number;
        };
        items: Array<{ rowNumber: number; status: string; errors: string[] }>;
      };

      expect(detail.job.status).toBe("PARTIAL_FAILURE");
      expect(detail.job.totalRows).toBe(3);
      expect(detail.job.publishedRows).toBe(1);
      expect(detail.job.duplicateRows).toBe(1);
      expect(detail.job.errorRows).toBe(1);
      expect(detail.job.stageHistory.map((s) => s.stage)).toEqual(
        expect.arrayContaining([
          "COLLECTING",
          "EXTRACTING",
          "NORMALIZING",
          "VALIDATING",
          "DEDUPLICATING",
          "ENRICHING",
          "PUBLISHING",
          "COMPLETED",
        ]),
      );

      // Verify only valid row was published and availability source is XLSX_IMPORT
      const db = getDb();
      const offers = await db
        .select()
        .from(supplierOffers)
        .where(
          eq(supplierOffers.supplierOrganizationId, supplierA.organizationId),
        );
      expect(offers).toHaveLength(1);
      expect(offers[0].sku).toBe("SECRET-SKU-OK-1");

      const availHistory = await db
        .select()
        .from(supplierOfferAvailabilityHistory)
        .where(eq(supplierOfferAvailabilityHistory.offerId, offers[0].id));
      expect(availHistory[0]?.source).toBe("XLSX_IMPORT");

      // Cross-tenant isolation: Supplier B cannot read or reprocess Supplier A's job
      as(supplierB.token);
      const listB = await listJobsRoute(
        request(
          "GET",
          `/api/offers/import/jobs?supplierOrganizationId=${supplierB.organizationId}`,
        ),
      );
      expect(listB.status).toBe(200);
      expect(((await listB.json()) as { jobs: unknown[] }).jobs).toEqual([]);

      const detailB = await getJobDetailRoute(
        request(
          "GET",
          `/api/offers/import/jobs/${job1Body.job.id}?supplierOrganizationId=${supplierB.organizationId}`,
        ),
        params(job1Body.job.id),
      );
      expect(detailB.status).toBe(404);

      const reprocessB = await reprocessJobRoute(
        request(
          "POST",
          `/api/offers/import/jobs/${job1Body.job.id}/reprocess`,
          { supplierOrganizationId: supplierB.organizationId },
        ),
        params(job1Body.job.id),
      );
      expect(reprocessB.status).toBe(404);

      // Reprocess failed row with correction override
      as(supplierA.token);
      const reprocessA = await reprocessJobRoute(
        request(
          "POST",
          `/api/offers/import/jobs/${job1Body.job.id}/reprocess`,
          {
            supplierOrganizationId: supplierA.organizationId,
            rowOverrides: {
              "4": {
                attributes: '{"principio_ativo":"Meloxicam","volume_ml":20}',
              },
            },
          },
        ),
        params(job1Body.job.id),
      );
      expect(reprocessA.status).toBe(202);
      const childJob = (await reprocessA.json()) as {
        job: { id: string; parentJobId: string };
      };
      expect(childJob.job.parentJobId).toBe(job1Body.job.id);

      // Worker HTTP route rejects missing secret and runs with valid secret
      const unauthWorker = await processIngestionRoute(
        request("POST", "/api/ingestion/process"),
      );
      expect(unauthWorker.status).toBe(401);

      const authWorker = await processIngestionRoute(
        new Request(origin + "/api/ingestion/process", {
          method: "POST",
          headers: {
            Origin: origin,
            Authorization: `Bearer ${workerSecret}`,
          },
        }),
      );
      expect(authWorker.status).toBe(200);

      // Verify corrected row is now published!
      const offersAfter = await db
        .select()
        .from(supplierOffers)
        .where(
          eq(supplierOffers.supplierOrganizationId, supplierA.organizationId),
        );
      expect(offersAfter.map((o) => o.sku).sort()).toEqual([
        "SECRET-SKU-FIX-3",
        "SECRET-SKU-OK-1",
      ]);
    }, 60_000);

    it("resolves saved mapping sheetName during enqueue when sheetName is omitted", async () => {
      as(supplierA.token);
      const saveMapRes = await saveMappingRoute(
        request("POST", "/api/offers/import/mappings", {
          supplierOrganizationId: supplierA.organizationId,
          name: "Mapeamento Aba Itens",
          sourceType: "XLSX",
          sheetName: "Itens",
          columnMap: {
            Codigo: "sku",
            Descricao: "product_name",
            Fabricante: "brand",
            Categoria: "category_slug",
            Preco: "reference_price",
            Disponibilidade: "availability_status",
            Atributos: "attributes",
          },
        }),
      );
      expect(saveMapRes.status).toBe(201);
      const savedMapping = (await saveMapRes.json()) as {
        mapping: { id: string; sheetName: string };
      };
      expect(savedMapping.mapping.sheetName).toBe("Itens");

      const multiSheetWorkbook = buildXlsxBuffer([
        {
          name: "Capa",
          rows: [["Resumo da planilha"], ["Sem cabeçalhos de catálogo"]],
        },
        {
          name: "Itens",
          rows: [
            [
              "Codigo",
              "Descricao",
              "Fabricante",
              "Categoria",
              "Preco",
              "Disponibilidade",
              "Atributos",
            ],
            [
              "SKU-SAVED-SHEET-1",
              "Vitamina Vet 50ml",
              "VetLab",
              "medicamentos-vet",
              "42,90",
              "AVAILABLE",
              '{"principio_ativo":"Complexo B","volume_ml":50}',
            ],
          ],
        },
      ]);

      // Preview with mappingId and no sheetName selects "Itens"
      const previewForm = new FormData();
      previewForm.append(
        "file",
        new File([new Uint8Array(multiSheetWorkbook)], "multi-sheet.xlsx", {
          type: XLSX_MIME,
        }),
      );
      previewForm.append("supplierOrganizationId", supplierA.organizationId);
      previewForm.append("mappingId", savedMapping.mapping.id);

      const previewRes = await previewXlsxRoute(
        multipartRequest("/api/offers/import/xlsx/preview", previewForm),
      );
      expect(previewRes.status).toBe(200);
      const previewBody = (await previewRes.json()) as {
        preview: {
          selectedSheet: string | null;
          summary: { validRows: number };
        };
      };
      expect(previewBody.preview.selectedSheet).toBe("Itens");
      expect(previewBody.preview.summary.validRows).toBe(1);

      // Enqueue with mappingId and NO sheetName must also resolve "Itens"
      const enqueueForm = new FormData();
      enqueueForm.append(
        "file",
        new File([new Uint8Array(multiSheetWorkbook)], "multi-sheet.xlsx", {
          type: XLSX_MIME,
        }),
      );
      enqueueForm.append("supplierOrganizationId", supplierA.organizationId);
      enqueueForm.append("mappingId", savedMapping.mapping.id);

      const enqueueRes = await enqueueJobRoute(
        multipartRequest("/api/offers/import/jobs", enqueueForm),
      );
      expect(enqueueRes.status).toBe(202);
      const enqueueBody = (await enqueueRes.json()) as {
        job: { id: string; sheetName: string | null; totalRows: number };
      };
      expect(enqueueBody.job.sheetName).toBe("Itens");
      expect(enqueueBody.job.totalRows).toBe(1);

      const workerResult = await processCatalogIngestionBatch(getDb());
      expect(workerResult.results).toHaveLength(1);
      expect(workerResult.results[0].status).toBe("SENT");

      const detailRes = await getJobDetailRoute(
        request(
          "GET",
          `/api/offers/import/jobs/${enqueueBody.job.id}?supplierOrganizationId=${supplierA.organizationId}`,
        ),
        params(enqueueBody.job.id),
      );
      expect(detailRes.status).toBe(200);
      const detailBody = (await detailRes.json()) as {
        job: {
          status: string;
          sheetName: string | null;
          publishedRows: number;
          errorRows: number;
        };
      };
      expect(detailBody.job.status).toBe("COMPLETED");
      expect(detailBody.job.sheetName).toBe("Itens");
      expect(detailBody.job.publishedRows).toBe(1);
      expect(detailBody.job.errorRows).toBe(0);
    }, 60_000);

    it("uses the exact sheet name to preview and import after a header-only first sheet", async () => {
      as(supplierA.token);
      const sheetName = " Itens ";
      const workbook = buildXlsxBuffer([
        { name: "Capa", rows: [["product_name"]] },
        {
          name: sheetName,
          rows: [
            ["product_name", "category_slug", "attributes"],
            [
              "Produto da segunda aba",
              "medicamentos-vet",
              '{"principio_ativo":"Teste","volume_ml":10}',
            ],
          ],
        },
      ]);
      const form = new FormData();
      form.append(
        "file",
        new File([new Uint8Array(workbook)], "catalogo.xlsx", {
          type: XLSX_MIME,
        }),
      );
      form.append("supplierOrganizationId", supplierA.organizationId);

      const empty = await previewXlsxRoute(
        multipartRequest("/api/offers/import/xlsx/preview", form),
      );
      expect(empty.status).toBe(422);
      await expect(empty.json()).resolves.toMatchObject({
        code: "EMPTY_SHEET",
        sheetNames: ["Capa", sheetName],
        selectedSheet: "Capa",
      });

      form.append("sheetName", sheetName);
      const next = await previewXlsxRoute(
        multipartRequest("/api/offers/import/xlsx/preview", form),
      );
      expect(next.status).toBe(200);
      await expect(next.json()).resolves.toMatchObject({
        preview: { selectedSheet: sheetName, summary: { validRows: 1 } },
      });

      const mappingName = "Aba com espaços";
      form.append("saveMappingName", mappingName);
      form.append(
        "columnMap",
        JSON.stringify({
          product_name: "product_name",
          category_slug: "category_slug",
          attributes: "attributes",
        }),
      );
      const enqueue = await enqueueJobRoute(
        multipartRequest("/api/offers/import/jobs", form),
      );
      expect(enqueue.status).toBe(202);
      await expect(enqueue.json()).resolves.toMatchObject({
        job: { sheetName },
      });
      const mappings = await listMappingsRoute(
        request(
          "GET",
          `/api/offers/import/mappings?supplierOrganizationId=${supplierA.organizationId}`,
        ),
      );
      expect(mappings.status).toBe(200);
      await expect(mappings.json()).resolves.toMatchObject({
        mappings: expect.arrayContaining([
          expect.objectContaining({ name: mappingName, sheetName }),
        ]),
      });
      const result = await processCatalogIngestionBatch(getDb());
      expect(result.results).toHaveLength(1);
      expect(result.results[0].status).toBe("SENT");
      const [product] = await getDb()
        .select({ id: canonicalProducts.id })
        .from(canonicalProducts)
        .where(eq(canonicalProducts.name, "Produto da segunda aba"));
      expect(product?.id).toBeDefined();
    });

    it("imports an XLSX row identifying the canonical product only by UUID", async () => {
      as(supplierA.token);
      const db = getDb();
      const [category] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, "medicamentos-vet"));
      const [product] = await db
        .insert(canonicalProducts)
        .values({
          categoryId: category.id,
          name: "Produto canônico para importação por UUID",
          attributes: { principio_ativo: "Teste", volume_ml: 10 },
        })
        .returning({ id: canonicalProducts.id });
      const workbook = buildXlsxBuffer([
        { name: "Itens", rows: [["product_id"], [product.id]] },
      ]);
      const form = new FormData();
      form.append(
        "file",
        new File([new Uint8Array(workbook)], "catalogo-uuid.xlsx", {
          type: XLSX_MIME,
        }),
      );
      form.append("supplierOrganizationId", supplierA.organizationId);

      const preview = await previewXlsxRoute(
        multipartRequest("/api/offers/import/xlsx/preview", form),
      );
      expect(preview.status).toBe(200);
      await expect(preview.json()).resolves.toMatchObject({
        preview: {
          summary: {
            validRows: 1,
            wouldCreateProducts: 0,
            wouldUpsertOffers: 1,
          },
        },
      });
      const enqueue = await enqueueJobRoute(
        multipartRequest("/api/offers/import/jobs", form),
      );
      expect(enqueue.status).toBe(202);
      const result = await processCatalogIngestionBatch(db);
      expect(result.results).toHaveLength(1);
      expect(result.results[0].status).toBe("SENT");
      const offers = await db
        .select({ organizationId: supplierOffers.supplierOrganizationId })
        .from(supplierOffers)
        .where(eq(supplierOffers.productId, product.id));
      expect(offers).toEqual([{ organizationId: supplierA.organizationId }]);
    }, 60_000);
  },
);
