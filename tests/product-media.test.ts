import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as listAdminMedia } from "@/app/api/admin/product-media/route";
import { PATCH as moderateMedia } from "@/app/api/admin/product-media/[id]/route";
import {
  GET as listProductMedia,
  POST as createProductMedia,
} from "@/app/api/products/[id]/media/route";
import {
  DELETE as deleteProductMediaRoute,
  PATCH as updateProductMediaRoute,
} from "@/app/api/products/[id]/media/[mediaId]/route";
import { GET as downloadProductMedia } from "@/app/api/products/[id]/media/[mediaId]/file/route";
import { getDb } from "@/db";
import {
  canonicalProducts,
  categories,
  privateStorageObjects,
  segments,
} from "@/db/schema";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  origin,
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

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const WEBP_BYTES = new Uint8Array([
  ...Buffer.from("RIFF"),
  0x10,
  0x00,
  0x00,
  0x00,
  ...Buffer.from("WEBPVP8 "),
]);
const PDF_BYTES = new Uint8Array(Buffer.from("%PDF-1.7\n1 0 obj\n%%EOF\n"));

function multipartRequest(
  path: string,
  fields: Record<string, string>,
  file: File,
) {
  const formData = new FormData();
  formData.set("file", file);
  for (const [k, v] of Object.entries(fields)) {
    formData.set(k, v);
  }
  return new Request(origin + path, {
    method: "POST",
    headers: { Origin: origin },
    body: formData,
  });
}

describe.skipIf(!managementUrl)(
  "product media private storage, provenance and moderation",
  () => {
    let drop: (() => Promise<void>) | undefined;
    let storageDir: string;
    let productId: string;
    let supplierA: Awaited<ReturnType<typeof registerCompany>>;
    let supplierB: Awaited<ReturnType<typeof registerCompany>>;
    let buyer: Awaited<ReturnType<typeof registerCompany>>;
    let admin: Awaited<ReturnType<typeof registerCompany>>;
    let supplierViewer: Awaited<ReturnType<typeof addMember>>;

    beforeAll(async () => {
      storageDir = mkdtempSync(join(tmpdir(), "supplyhub-media-test-"));
      vi.stubEnv("STORAGE_DRIVER", "local");
      vi.stubEnv("STORAGE_LOCAL_DIR", storageDir);
      drop = await createTestDatabase("supplyhub_product_media");
      await resetRateLimitsForTests();

      supplierA = await registerCompany(9101, "SUPPLIER");
      supplierB = await registerCompany(9102, "SUPPLIER");
      buyer = await registerCompany(9103, "BUYER");
      admin = await registerCompany(9104, "HYBRID");
      await promoteToPlatformAdmin(admin.userId);
      supplierViewer = await addMember(
        supplierA.organizationId,
        "VIEWER",
        "viewer-media@example.com",
      );

      const db = getDb();
      const [seg] = await db
        .insert(segments)
        .values({ slug: "media-seg", name: "Segmento Mídia" })
        .returning({ id: segments.id });
      const [cat] = await db
        .insert(categories)
        .values({
          segmentId: seg.id,
          slug: "media-cat",
          name: "Categoria Mídia",
        })
        .returning({ id: categories.id });
      const [prod] = await db
        .insert(canonicalProducts)
        .values({
          categoryId: cat.id,
          name: "Álcool Gel 70% 5L",
          brand: "Higieniza",
        })
        .returning({ id: canonicalProducts.id });
      productId = prod.id;
    });

    afterAll(async () => {
      await drop?.();
      rmSync(storageDir, { recursive: true, force: true });
    });

    it("denies anonymous access to product media listing and private file downloads", async () => {
      cookie.value = undefined;
      const listRes = await listProductMedia(
        request("GET", `/api/products/${productId}/media`),
        params(productId),
      );
      expect(listRes.status).toBe(401);

      const fileRes = await downloadProductMedia(
        request(
          "GET",
          `/api/products/${productId}/media/11111111-1111-4111-8111-111111111111/file`,
        ),
        {
          params: Promise.resolve({
            id: productId,
            mediaId: "11111111-1111-4111-8111-111111111111",
          }),
        },
      );
      expect(fileRes.status).toBe(401);
    });

    it("validates binary signatures (PNG/JPG/WEBP/PDF), rejects spoofed extensions, oversize files and unauthorized URLs", async () => {
      cookie.value = supplierA.token;

      // Spoofed PNG (plain text bytes with .png extension) -> 415
      const spoofed = new File(["<html>not a png</html>"], "fake.png", {
        type: "image/png",
      });
      const spoofRes = await createProductMedia(
        multipartRequest(
          `/api/products/${productId}/media`,
          {
            altText: "Foto falsa",
            provenance: "Origem",
            license: "Licença",
          },
          spoofed,
        ),
        params(productId),
      );
      expect(spoofRes.status).toBe(415);

      // Oversize (> 10 MiB) -> 413
      const big = new Uint8Array(10 * 1024 * 1024 + 1);
      big.set(PNG_BYTES, 0);
      const bigFile = new File([big], "grande.png", { type: "image/png" });
      const bigRes = await createProductMedia(
        multipartRequest(
          `/api/products/${productId}/media`,
          {
            altText: "Arquivo grande",
            provenance: "Origem",
            license: "Licença",
          },
          bigFile,
        ),
        params(productId),
      );
      expect(bigRes.status).toBe(413);

      // Unauthorized external URL -> 400
      const badUrlRes = await createProductMedia(
        request("POST", `/api/products/${productId}/media`, {
          externalUrl: "https://evil.example.org/image.png",
          mime: "image/png",
          altText: "Imagem não autorizada",
          provenance: "Terceiro",
          license: "Desconhecida",
        }),
        params(productId),
      );
      expect(badUrlRes.status).toBe(400);

      // Valid PNG, JPEG, WEBP, PDF uploads succeed
      for (const [bytes, name, mime] of [
        [PNG_BYTES, "frontal.png", "image/png"],
        [JPEG_BYTES, "lateral.jpg", "image/jpeg"],
        [WEBP_BYTES, "embalagem.webp", "image/webp"],
        [PDF_BYTES, "ficha.pdf", "application/pdf"],
      ] as const) {
        const res = await createProductMedia(
          multipartRequest(
            `/api/products/${productId}/media`,
            {
              altText: `Mídia ${name}`,
              provenance: "Acervo Fornecedor A",
              license: "Uso comercial próprio",
              sortOrder: "1",
            },
            new File([bytes], name, { type: mime }),
          ),
          params(productId),
        );
        expect(res.status, name).toBe(201);
        const body = (await res.json()) as {
          media: {
            id: string;
            mime: string;
            scope: string;
            reviewStatus: string;
          };
        };
        expect(body.media.mime).toBe(mime);
        expect(body.media.scope).toBe("TENANT");
        expect(body.media.reviewStatus).toBe("PENDING");
      }

      // Valid authorized HTTPS URL succeeds
      const okUrlRes = await createProductMedia(
        request("POST", `/api/products/${productId}/media`, {
          externalUrl: "https://cdn.supplyhub.com.br/produtos/alcool-gel.png",
          mime: "image/png",
          altText: "Foto oficial CDN",
          provenance: "Fabricante Higieniza",
          license: "Autorização do fabricante",
          sortOrder: 5,
        }),
        params(productId),
      );
      expect(okUrlRes.status).toBe(201);
    });

    it("enforces cross-tenant isolation, prevents tenants from overwriting global media, and supports admin moderation & removal", async () => {
      // Non-admin cannot create GLOBAL media
      cookie.value = supplierA.token;
      const spoofGlobal = await createProductMedia(
        request("POST", `/api/products/${productId}/media`, {
          externalUrl: "https://cdn.supplyhub.com.br/produtos/spoof-global.png",
          mime: "image/png",
          altText: "Tentativa global",
          provenance: "Fornecedor A",
          license: "Própria",
          scope: "GLOBAL",
        }),
        params(productId),
      );
      expect(spoofGlobal.status).toBe(403);

      // VIEWER and BUYER cannot upload media
      for (const token of [supplierViewer.token, buyer.token]) {
        cookie.value = token;
        const denied = await createProductMedia(
          request("POST", `/api/products/${productId}/media`, {
            externalUrl: "https://cdn.supplyhub.com.br/produtos/denied.png",
            mime: "image/png",
            altText: "Sem permissão",
            provenance: "Origem",
            license: "Licença",
          }),
          params(productId),
        );
        expect(denied.status).toBe(403);
      }

      // Supplier A uploads private TENANT PNG
      cookie.value = supplierA.token;
      const tenantUploadRes = await createProductMedia(
        multipartRequest(
          `/api/products/${productId}/media`,
          {
            altText: "Rótulo exclusivo Fornecedor A",
            provenance: "Estúdio Fornecedor A",
            license: "Acervo próprio",
            sortOrder: "2",
          },
          new File([PNG_BYTES], "tenant-a.png", { type: "image/png" }),
        ),
        params(productId),
      );
      expect(tenantUploadRes.status).toBe(201);
      const { media: tenantMedia } = (await tenantUploadRes.json()) as {
        media: { id: string; contentUrl: string };
      };

      // Supplier A can download own TENANT media with private no-store headers
      const ownDownload = await downloadProductMedia(
        request("GET", tenantMedia.contentUrl),
        { params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }) },
      );
      expect(ownDownload.status).toBe(200);
      expect(ownDownload.headers.get("Cache-Control")).toBe(
        "private, no-store",
      );
      expect(ownDownload.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(ownDownload.headers.get("Content-Type")).toBe("image/png");

      // Supplier B and Buyer CANNOT see, download, edit, or delete Supplier A's TENANT media
      for (const otherToken of [supplierB.token, buyer.token]) {
        cookie.value = otherToken;
        const otherList = await listProductMedia(
          request("GET", `/api/products/${productId}/media`),
          params(productId),
        );
        const { items } = (await otherList.json()) as {
          items: Array<{ id: string }>;
        };
        expect(items.some((i) => i.id === tenantMedia.id)).toBe(false);

        const otherDownload = await downloadProductMedia(
          request("GET", tenantMedia.contentUrl),
          {
            params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }),
          },
        );
        expect(otherDownload.status).toBe(404);
      }

      cookie.value = supplierB.token;
      const crossPatch = await updateProductMediaRoute(
        request("PATCH", `/api/products/${productId}/media/${tenantMedia.id}`, {
          altText: "Tentativa IDOR",
        }),
        { params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }) },
      );
      expect(crossPatch.status).toBe(404);

      const crossDelete = await deleteProductMediaRoute(
        request("DELETE", `/api/products/${productId}/media/${tenantMedia.id}`),
        { params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }) },
      );
      expect(crossDelete.status).toBe(404);

      // Platform Admin uploads GLOBAL PNG (auto-approved)
      cookie.value = admin.token;
      const globalUploadRes = await createProductMedia(
        multipartRequest(
          `/api/products/${productId}/media`,
          {
            altText: "Foto global oficial do produto",
            provenance: "Catálogo oficial do fabricante",
            license: "Autorização global B2B",
            sortOrder: "0",
            scope: "GLOBAL",
          },
          new File([PNG_BYTES], "global.png", { type: "image/png" }),
        ),
        params(productId),
      );
      expect(globalUploadRes.status).toBe(201);
      const { media: globalMedia } = (await globalUploadRes.json()) as {
        media: {
          id: string;
          scope: string;
          reviewStatus: string;
          contentUrl: string;
        };
      };
      expect(globalMedia.scope).toBe("GLOBAL");
      expect(globalMedia.reviewStatus).toBe("APPROVED");

      // Buyer can list and download GLOBAL APPROVED media
      cookie.value = buyer.token;
      const buyerList = await listProductMedia(
        request("GET", `/api/products/${productId}/media`),
        params(productId),
      );
      expect(buyerList.status).toBe(200);
      const buyerBody = (await buyerList.json()) as {
        items: Array<{ id: string; provenance: string; license: string }>;
      };
      expect(buyerBody.items.map((i) => i.id)).toContain(globalMedia.id);

      const buyerDownload = await downloadProductMedia(
        request("GET", globalMedia.contentUrl),
        { params: Promise.resolve({ id: productId, mediaId: globalMedia.id }) },
      );
      expect(buyerDownload.status).toBe(200);

      // Supplier A CANNOT overwrite or delete GLOBAL media -> 403
      cookie.value = supplierA.token;
      const overwriteGlobal = await updateProductMediaRoute(
        request("PATCH", `/api/products/${productId}/media/${globalMedia.id}`, {
          altText: "Sobrescrevendo global",
        }),
        { params: Promise.resolve({ id: productId, mediaId: globalMedia.id }) },
      );
      expect(overwriteGlobal.status).toBe(403);

      const deleteGlobal = await deleteProductMediaRoute(
        request("DELETE", `/api/products/${productId}/media/${globalMedia.id}`),
        { params: Promise.resolve({ id: productId, mediaId: globalMedia.id }) },
      );
      expect(deleteGlobal.status).toBe(403);

      // Non-admin cannot access admin moderation endpoints
      const deniedAdminList = await listAdminMedia(
        request("GET", "/api/admin/product-media"),
      );
      expect(deniedAdminList.status).toBe(403);

      const deniedModerate = await moderateMedia(
        request("PATCH", `/api/admin/product-media/${tenantMedia.id}`, {
          reviewStatus: "APPROVED",
        }),
        params(tenantMedia.id),
      );
      expect(deniedModerate.status).toBe(403);

      // Admin lists queue, approves and promotes tenantMedia to GLOBAL, then removes it
      cookie.value = admin.token;
      const adminListRes = await listAdminMedia(
        request("GET", `/api/admin/product-media?productId=${productId}`),
      );
      expect(adminListRes.status).toBe(200);

      const promoteRes = await moderateMedia(
        request("PATCH", `/api/admin/product-media/${tenantMedia.id}`, {
          reviewStatus: "APPROVED",
          scope: "GLOBAL",
          reviewNote: "Proveniência verificada.",
        }),
        params(tenantMedia.id),
      );
      expect(promoteRes.status).toBe(200);

      // Now buyer can download the promoted media
      cookie.value = buyer.token;
      const buyerPromotedDownload = await downloadProductMedia(
        request("GET", tenantMedia.contentUrl),
        { params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }) },
      );
      expect(buyerPromotedDownload.status).toBe(200);

      // Admin removes the media with mandatory reason -> purges private storage object
      cookie.value = admin.token;
      const storageCountBefore = await getDb()
        .select({ count: sql<number>`count(*)::int` })
        .from(privateStorageObjects);

      const removeRes = await moderateMedia(
        request("PATCH", `/api/admin/product-media/${tenantMedia.id}`, {
          reviewStatus: "REMOVED",
          reviewNote: "Licença expirada pelo fabricante.",
        }),
        params(tenantMedia.id),
      );
      expect(removeRes.status).toBe(200);

      const storageCountAfter = await getDb()
        .select({ count: sql<number>`count(*)::int` })
        .from(privateStorageObjects);
      expect(storageCountAfter[0].count).toBe(storageCountBefore[0].count - 1);

      // Removed media is no longer downloadable even by admin -> 404
      const removedDownload = await downloadProductMedia(
        request("GET", tenantMedia.contentUrl),
        { params: Promise.resolve({ id: productId, mediaId: tenantMedia.id }) },
      );
      expect(removedDownload.status).toBe(404);

      // Removed media cannot be reactivated -> 409
      const reactivateRes = await moderateMedia(
        request("PATCH", `/api/admin/product-media/${tenantMedia.id}`, {
          reviewStatus: "APPROVED",
        }),
        params(tenantMedia.id),
      );
      expect(reactivateRes.status).toBe(409);
    });
  },
);
