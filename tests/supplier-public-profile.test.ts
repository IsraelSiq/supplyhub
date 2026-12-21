import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PATCH as moderateProfileRoute } from "@/app/api/admin/supplier-profiles/[organizationId]/route";
import {
  GET as getMyProfile,
  PUT as putMyProfile,
} from "@/app/api/supplier-profile/me/route";
import { getDb } from "@/db";
import { organizations, supplierPublicProfiles } from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import {
  getPublicSupplierShowcase,
  moderateSupplierPublicProfile,
  supplierPublicProfileInput,
  upsertMySupplierPublicProfile,
  type SupplierPublicProfileInput,
} from "@/modules/suppliers/public-profile";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  promoteToPlatformAdmin,
  registerCompany,
  request,
} from "./support/postgres";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.value }) }),
}));

function platformAdminViewer(userId: string): Viewer {
  return {
    userId,
    userName: "Admin",
    email: "admin@example.com",
    isPlatformAdmin: true,
    organizationId: randomUUID(),
    organizationName: "Administração",
    organizationStatus: "ACTIVE",
    isBuyer: false,
    isSupplier: false,
    role: "OWNER",
  };
}

async function currentProfileUpdatedAt(organizationId: string) {
  const [profile] = await getDb()
    .select({ updatedAt: supplierPublicProfiles.updatedAt })
    .from(supplierPublicProfiles)
    .where(eq(supplierPublicProfiles.organizationId, organizationId));
  if (!profile) throw new Error("Perfil público não encontrado no teste.");
  return profile.updatedAt;
}

function input(slug: string): SupplierPublicProfileInput {
  return {
    slug,
    displayName: "VetSul Comercial",
    headline: "Insumos veterinários para redes e clínicas",
    description: "Distribuição B2B com catálogo ativo e atendimento comercial.",
    website: "https://vetsul.example.com",
    contactEmail: "vendas@example.com",
    contactPhone: "+55 11 3000-0000",
    contactWhatsapp: "+55 11 90000-0000",
    showContactEmail: true,
    showContactPhone: false,
    showContactWhatsapp: true,
    showCoverage: true,
    showOffers: true,
    published: true,
    indexingAllowed: false,
  };
}

describe.skipIf(!managementUrl)("supplier public showcase", () => {
  let drop: (() => Promise<void>) | undefined;
  let supplier: Awaited<ReturnType<typeof registerCompany>>;
  let secondSupplier: Awaited<ReturnType<typeof registerCompany>>;
  let buyer: Awaited<ReturnType<typeof registerCompany>>;
  let platformAdmin: Awaited<ReturnType<typeof registerCompany>>;
  let slug: string;
  let activeOfferId: string;
  let inactiveOfferId: string;

  beforeAll(async () => {
    drop = await createTestDatabase("supplyhub_public_profile");
    cookie.value = undefined;
    supplier = await registerCompany(99120001, "SUPPLIER");
    secondSupplier = await registerCompany(99120002, "SUPPLIER");
    buyer = await registerCompany(99120003, "BUYER");
    platformAdmin = await registerCompany(99120004, "BUYER");
    await promoteToPlatformAdmin(platformAdmin.userId);
    slug = `vetsul-${randomUUID().slice(0, 8)}`;
    await getDb()
      .update(organizations)
      .set({ status: "ACTIVE" })
      .where(eq(organizations.id, supplier.organizationId));

    const segment = randomUUID();
    const category = randomUUID();
    const activeProduct = randomUUID();
    const inactiveProduct = randomUUID();
    activeOfferId = randomUUID();
    inactiveOfferId = randomUUID();
    await getDb().transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO segments (id, slug, name) VALUES (${segment}, 'vet', 'Veterinária')`,
      );
      await tx.execute(
        sql`INSERT INTO categories (id, segment_id, slug, name) VALUES (${category}, ${segment}, 'insumos', 'Insumos')`,
      );
      await tx.execute(
        sql`INSERT INTO canonical_products (id, category_id, name, brand) VALUES
          (${activeProduct}, ${category}, 'Soro fisiológico', 'VetLab'),
          (${inactiveProduct}, ${category}, 'Luva descartável', 'VetLab')`,
      );
      await tx.execute(
        sql`INSERT INTO supplier_offers (id, supplier_organization_id, product_id, price_mode, reference_price_cents, is_active)
          VALUES (${activeOfferId}, ${supplier.organizationId}, ${activeProduct}, 'PUBLIC_PRICE', NULL, true)`,
      );
      await tx.execute(
        sql`INSERT INTO supplier_offer_price_tiers (offer_id, min_quantity, unit_price_cents)
          VALUES (${activeOfferId}, 1, 1299)`,
      );
      await tx.execute(
        sql`INSERT INTO supplier_offers (id, supplier_organization_id, product_id, price_mode, reference_price_cents, is_active)
          VALUES (${inactiveOfferId}, ${supplier.organizationId}, ${inactiveProduct}, 'PUBLIC_PRICE', 899, false)`,
      );
      await tx.execute(
        sql`INSERT INTO supplier_coverage_areas (organization_id, type, state, city)
          VALUES (${supplier.organizationId}, 'CITY', 'SP', 'São Paulo')`,
      );
    });
  });

  afterAll(async () => {
    await drop?.();
  });

  it("keeps the showcase hidden until moderation and exposes only approved public data", async () => {
    const profile = await upsertMySupplierPublicProfile(supplier, input(slug));
    expect(profile.reviewStatus).toBe("PENDING");
    expect(await getPublicSupplierShowcase(getDb(), slug)).toBeNull();

    await moderateSupplierPublicProfile(
      getDb(),
      platformAdminViewer(supplier.userId),
      supplier.organizationId,
      { status: "APPROVED", expectedUpdatedAt: profile.updatedAt },
    );

    const showcase = await getPublicSupplierShowcase(getDb(), slug);
    expect(showcase).toMatchObject({
      slug,
      name: "VetSul Comercial",
      contactEmail: "vendas@example.com",
      contactPhone: null,
      contactWhatsapp: "+55 11 90000-0000",
      indexingAllowed: false,
      reviewStatus: "APPROVED",
      coverage: ["São Paulo/SP"],
      categories: ["Insumos"],
    });
    expect(showcase?.offers.map((offer) => offer.id)).toEqual([activeOfferId]);
    expect(showcase?.offers[0]).toMatchObject({
      referencePriceCents: null,
      tiers: [
        {
          minQuantity: 1,
          maxQuantity: null,
          unitPriceCents: 1299,
        },
      ],
    });
    expect(showcase?.offers[0]).not.toHaveProperty("supplierOrganizationId");
    expect(showcase).not.toHaveProperty("cnpj");
    expect(showcase).not.toHaveProperty("addressLine");
    expect(showcase).not.toHaveProperty("legalName");
    expect(showcase).not.toHaveProperty("documents");
    expect(showcase).not.toHaveProperty("rfqs");
    expect(inactiveOfferId).toBeTruthy();
  });

  it("enforces supplier and platform-admin roles on the API routes", async () => {
    const viewerMember = await addMember(
      supplier.organizationId,
      "VIEWER",
      `viewer-${randomUUID()}@example.com`,
    );

    cookie.value = buyer.token;
    expect(
      (await getMyProfile(request("GET", "/api/supplier-profile/me"))).status,
    ).toBe(403);
    expect(
      (
        await moderateProfileRoute(
          request("PATCH", "/api/admin/supplier-profiles/x", {
            status: "APPROVED",
          }),
          {
            params: Promise.resolve({
              organizationId: secondSupplier.organizationId,
            }),
          },
        )
      ).status,
    ).toBe(403);

    cookie.value = viewerMember.token;
    expect(
      (await getMyProfile(request("GET", "/api/supplier-profile/me"))).status,
    ).toBe(200);
    expect(
      (
        await putMyProfile(
          request("PUT", "/api/supplier-profile/me", input(slug)),
        )
      ).status,
    ).toBe(403);

    cookie.value = platformAdmin.token;
    await upsertMySupplierPublicProfile(supplier, {
      ...input(slug),
      headline: "Versão pendente para a rota de moderação",
    });
    const expectedUpdatedAt = await currentProfileUpdatedAt(
      supplier.organizationId,
    );
    const moderated = await moderateProfileRoute(
      request("PATCH", "/api/admin/supplier-profiles/x", {
        status: "APPROVED",
        expectedUpdatedAt: expectedUpdatedAt.toISOString(),
      }),
      {
        params: Promise.resolve({
          organizationId: supplier.organizationId,
        }),
      },
    );
    expect(moderated.status, await moderated.clone().text()).toBe(200);

    const replacement = await upsertMySupplierPublicProfile(supplier, {
      ...input(slug),
      headline: "Versão substituída antes da decisão da fila antiga",
    });
    const currentModeration = await moderateProfileRoute(
      request("PATCH", "/api/admin/supplier-profiles/x", {
        status: "APPROVED",
        expectedUpdatedAt: replacement.updatedAt.toISOString(),
      }),
      {
        params: Promise.resolve({
          organizationId: supplier.organizationId,
        }),
      },
    );
    expect(currentModeration.status).toBe(200);

    const staleModeration = await moderateProfileRoute(
      request("PATCH", "/api/admin/supplier-profiles/x", {
        status: "APPROVED",
        expectedUpdatedAt: expectedUpdatedAt.toISOString(),
      }),
      {
        params: Promise.resolve({
          organizationId: supplier.organizationId,
        }),
      },
    );
    expect(staleModeration.status).toBe(409);
    await expect(staleModeration.json()).resolves.toMatchObject({
      error: expect.stringContaining("foi alterada após a prévia"),
    });
  });

  it("restricts profile inserts to supplier organizations even for tenant owners", async () => {
    await expect(
      withTenant(buyer, "company:write", (tx) =>
        tx.execute(sql`INSERT INTO supplier_public_profiles
          (organization_id, slug, display_name)
          VALUES (${buyer.organizationId}, 'buyer-profile', 'Buyer')`),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
  });

  it("forces tenant inserts back to pending even with spoofed moderation fields", async () => {
    await withTenant(secondSupplier, "company:write", async (tx) => {
      await tx.execute(sql`INSERT INTO supplier_public_profiles
        (organization_id, slug, display_name, review_status, reviewed_at)
        VALUES (${secondSupplier.organizationId}, 'spoofed-review', 'Spoofed', 'APPROVED', now())`);
      const rows = await tx.execute<{
        review_status: string;
        reviewed_at: Date | null;
      }>(
        sql`SELECT review_status, reviewed_at FROM supplier_public_profiles
          WHERE organization_id = ${secondSupplier.organizationId}`,
      );
      expect(rows).toEqual([{ review_status: "PENDING", reviewed_at: null }]);
    });
  });

  it("does not let a tenant write moderation fields directly", async () => {
    await expect(
      withTenant(supplier, "company:write", async (tx) =>
        tx.execute(
          sql`UPDATE supplier_public_profiles SET review_status = 'APPROVED'
            WHERE organization_id = ${supplier.organizationId}`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
  });

  it("returns approved content to moderation whenever the supplier edits it", async () => {
    const current = await getPublicSupplierShowcase(getDb(), slug);
    expect(current?.reviewStatus).toBe("APPROVED");
    const updated = await upsertMySupplierPublicProfile(supplier, {
      ...input(slug),
      headline: "Novo posicionamento comercial",
    });
    expect(updated.reviewStatus).toBe("PENDING");
    expect(updated.reviewedAt).toBeNull();
    expect(await getPublicSupplierShowcase(getDb(), slug)).toBeNull();
  });

  it("rejects moderation decisions for a stale content version", async () => {
    const reviewed = await upsertMySupplierPublicProfile(supplier, {
      ...input(slug),
      headline: "Versão revisada pela moderação",
    });
    const staleVersion = new Date(reviewed.updatedAt.getTime() - 1);
    await expect(
      moderateSupplierPublicProfile(
        getDb(),
        platformAdminViewer(supplier.userId),
        supplier.organizationId,
        { status: "APPROVED", expectedUpdatedAt: staleVersion },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await getPublicSupplierShowcase(getDb(), slug)).toBeNull();

    await moderateSupplierPublicProfile(
      getDb(),
      platformAdminViewer(supplier.userId),
      supplier.organizationId,
      { status: "APPROVED", expectedUpdatedAt: reviewed.updatedAt },
    );
    expect(await getPublicSupplierShowcase(getDb(), slug)).not.toBeNull();

    await expect(
      moderateSupplierPublicProfile(
        getDb(),
        platformAdminViewer(supplier.userId),
        supplier.organizationId,
        { status: "APPROVED", expectedUpdatedAt: reviewed.updatedAt },
      ),
    ).rejects.toMatchObject({ status: 409 });

    const replacement = await upsertMySupplierPublicProfile(supplier, {
      ...input(slug),
      headline: "Versão nova aprovada em outra fila",
    });
    await moderateSupplierPublicProfile(
      getDb(),
      platformAdminViewer(supplier.userId),
      supplier.organizationId,
      { status: "APPROVED", expectedUpdatedAt: replacement.updatedAt },
    );
    await expect(
      moderateSupplierPublicProfile(
        getDb(),
        platformAdminViewer(supplier.userId),
        supplier.organizationId,
        { status: "APPROVED", expectedUpdatedAt: reviewed.updatedAt },
      ),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("foi alterada após a prévia"),
    });
  });

  it("keeps the approved public name immutable when the organization is renamed", async () => {
    const publicSlug = `immutable-${randomUUID().slice(0, 8)}`;
    const saved = await upsertMySupplierPublicProfile(secondSupplier, {
      ...input(publicSlug),
      displayName: "Nome público aprovado",
    });
    expect(saved.displayName).toBe("Nome público aprovado");
    expect(
      supplierPublicProfileInput.safeParse({
        ...input(`blank-${randomUUID().slice(0, 8)}`),
        displayName: "",
      }).success,
    ).toBe(false);
    expect(
      supplierPublicProfileInput.safeParse({
        ...input(`long-${randomUUID().slice(0, 8)}`),
        displayName: "Nome de empresa com até 200 caracteres".padEnd(200, "x"),
      }).success,
    ).toBe(true);

    await getDb()
      .update(organizations)
      .set({ tradeName: "Nome alterado sem nova moderação" })
      .where(eq(organizations.id, secondSupplier.organizationId));
    const showcase = await getPublicSupplierShowcase(getDb(), publicSlug, {
      includeUnpublished: true,
    });
    expect(showcase?.name).toBe("Nome público aprovado");
  });
});
