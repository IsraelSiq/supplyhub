import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  organizations,
  supplierCoverageAreas,
  supplierPublicProfiles,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError, isUniqueViolation } from "@/modules/auth-orgs/errors";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import { listOffers } from "@/modules/catalog/offers";
import type { NormalizedPriceTier } from "@/modules/catalog/price-tiers";

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null);

const nullablePhone = z
  .string()
  .trim()
  .max(20)
  .refine(
    (value) => value === "" || /^\+?[\d() -]{8,19}$/.test(value),
    "Telefone inválido.",
  )
  .transform((value) => value || null);

export const supplierPublicProfileInput = z.strictObject({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(120)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Use apenas letras minúsculas, números e hífens no endereço público.",
    ),
  displayName: z.string().trim().min(1).max(200),
  headline: nullableText(160),
  description: nullableText(2000),
  website: z
    .string()
    .trim()
    .max(300)
    .refine((value) => {
      if (!value) return true;
      const url = URL.parse(value);
      return url?.protocol === "https:";
    }, "Informe um site com https://.")
    .transform((value) => value || null),
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .refine((value) => value === "" || z.email().safeParse(value).success, {
      message: "E-mail inválido.",
    })
    .transform((value) => value || null),
  contactPhone: nullablePhone,
  contactWhatsapp: nullablePhone,
  showContactEmail: z.boolean(),
  showContactPhone: z.boolean(),
  showContactWhatsapp: z.boolean(),
  showCoverage: z.boolean(),
  showOffers: z.boolean(),
  published: z.boolean(),
  indexingAllowed: z.boolean(),
});

export type SupplierPublicProfileInput = z.infer<
  typeof supplierPublicProfileInput
>;
export type SupplierPublicProfileRow =
  typeof supplierPublicProfiles.$inferSelect;
export type SupplierPublicProfileReviewStatus =
  SupplierPublicProfileRow["reviewStatus"];

export type SupplierCoverageSummary = {
  type: (typeof supplierCoverageAreas.$inferSelect)["type"];
  state: string | null;
  city: string | null;
};

export type SupplierShowcaseOffer = {
  id: string;
  productId: string;
  productName: string;
  productBrand: string | null;
  categoryName: string;
  packLabel: string;
  minOrderQuantity: number;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE";
  referencePriceCents: number | null;
  tiers: NormalizedPriceTier[];
};

export type SupplierShowcase = {
  organizationId: string;
  slug: string;
  name: string;
  headline: string | null;
  description: string | null;
  website: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contactWhatsapp: string | null;
  coverage: string[];
  categories: string[];
  offers: SupplierShowcaseOffer[];
  published: boolean;
  indexingAllowed: boolean;
  reviewStatus: SupplierPublicProfileReviewStatus;
  reviewNote: string | null;
};

function coverageLabel(area: SupplierCoverageSummary) {
  if (area.type === "BRASIL") return "Atende todo o Brasil";
  if (area.type === "STATE" && area.state) return `Estado de ${area.state}`;
  if (area.type === "CITY" && area.city && area.state) {
    return `${area.city}/${area.state}`;
  }
  return "Faixas de CEP sob consulta";
}

export function buildSupplierShowcase(params: {
  profile: SupplierPublicProfileRow;
  coverage: SupplierCoverageSummary[];
  offers: SupplierShowcaseOffer[];
}): SupplierShowcase {
  const { profile } = params;
  const categories = [
    ...new Set(params.offers.map((offer) => offer.categoryName)),
  ].sort((a, b) => a.localeCompare(b, "pt-BR"));
  return {
    organizationId: profile.organizationId,
    slug: profile.slug,
    name: profile.displayName,
    headline: profile.headline,
    description: profile.description,
    website: profile.website,
    contactEmail: profile.showContactEmail ? profile.contactEmail : null,
    contactPhone: profile.showContactPhone ? profile.contactPhone : null,
    contactWhatsapp: profile.showContactWhatsapp
      ? profile.contactWhatsapp
      : null,
    coverage: profile.showCoverage
      ? [...new Set(params.coverage.map(coverageLabel))]
      : [],
    categories: profile.showOffers ? categories : [],
    offers: profile.showOffers ? params.offers : [],
    published: profile.published,
    indexingAllowed: profile.indexingAllowed,
    reviewStatus: profile.reviewStatus,
    reviewNote: profile.reviewNote,
  };
}

function toShowcaseOffer(
  offer: Awaited<ReturnType<typeof listOffers>>[number],
): SupplierShowcaseOffer {
  return {
    id: offer.id,
    productId: offer.productId,
    productName: offer.productName,
    productBrand: offer.productBrand,
    categoryName: offer.categoryName,
    packLabel: offer.packLabel,
    minOrderQuantity: offer.minOrderQuantity,
    priceMode: offer.priceMode,
    referencePriceCents:
      offer.priceMode === "PUBLIC_PRICE" ? offer.referencePriceCents : null,
    tiers: offer.priceMode === "PUBLIC_PRICE" ? offer.tiers : [],
  };
}

async function listCoverage(
  db: Database | Transaction,
  organizationId: string,
) {
  return db
    .select({
      type: supplierCoverageAreas.type,
      state: supplierCoverageAreas.state,
      city: supplierCoverageAreas.city,
    })
    .from(supplierCoverageAreas)
    .where(eq(supplierCoverageAreas.organizationId, organizationId))
    .orderBy(asc(supplierCoverageAreas.createdAt));
}

export async function getMySupplierPublicProfile(identity: TenantIdentity) {
  return withTenant(identity, "company:read", async (tx, tenant) => {
    const [organization] = await tx
      .select({
        id: organizations.id,
        legalName: organizations.legalName,
        tradeName: organizations.tradeName,
        isSupplier: organizations.isSupplier,
      })
      .from(organizations)
      .where(eq(organizations.id, tenant.organizationId));
    if (!organization?.isSupplier) {
      throw new AuthError(
        403,
        "A vitrine pública é exclusiva de empresas fornecedoras.",
      );
    }
    const [profile] = await tx
      .select()
      .from(supplierPublicProfiles)
      .where(eq(supplierPublicProfiles.organizationId, tenant.organizationId));
    const coverage = await listCoverage(tx, tenant.organizationId);
    const offerRows = await listOffers(tx, {
      supplierOrganizationId: tenant.organizationId,
      activeOnly: true,
    });
    const offers = offerRows.map(toShowcaseOffer);
    return {
      organization,
      profile: profile ?? null,
      coverage,
      offers,
      canEdit: hasPermission(tenant.role, "company:write"),
    };
  });
}

export async function upsertMySupplierPublicProfile(
  identity: TenantIdentity,
  input: SupplierPublicProfileInput,
) {
  try {
    return await withTenant(identity, "company:write", async (tx, tenant) => {
      const [organization] = await tx
        .select({ id: organizations.id, isSupplier: organizations.isSupplier })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      if (!organization?.isSupplier) {
        throw new AuthError(
          403,
          "A vitrine pública é exclusiva de empresas fornecedoras.",
        );
      }
      const [profile] = await tx
        .insert(supplierPublicProfiles)
        .values({ ...input, organizationId: tenant.organizationId })
        .onConflictDoUpdate({
          target: supplierPublicProfiles.organizationId,
          set: { ...input, updatedAt: new Date() },
        })
        .returning();
      return profile;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AuthError(
        409,
        "Este endereço público já está em uso por outro fornecedor.",
      );
    }
    throw error;
  }
}

export const supplierPublicProfileModerationInput = z.strictObject({
  status: z.enum(["APPROVED", "REJECTED"]),
  expectedUpdatedAt: z.iso.datetime().transform((value) => new Date(value)),
  reason: z.string().trim().max(500).optional(),
});
export type SupplierPublicProfileModerationInput = z.infer<
  typeof supplierPublicProfileModerationInput
>;

export async function moderateSupplierPublicProfile(
  db: Database,
  actor: Viewer,
  rawOrganizationId: string,
  input: SupplierPublicProfileModerationInput,
  ip?: string,
  correlationId?: string,
) {
  if (!z.string().uuid().safeParse(rawOrganizationId).success) {
    throw new AuthError(404, "Vitrine não encontrada.");
  }
  const organizationId = rawOrganizationId.toLowerCase();
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        organizationId: supplierPublicProfiles.organizationId,
        reviewStatus: supplierPublicProfiles.reviewStatus,
        updatedAt: supplierPublicProfiles.updatedAt,
      })
      .from(supplierPublicProfiles)
      .where(eq(supplierPublicProfiles.organizationId, organizationId))
      .for("update");
    if (!current) throw new AuthError(404, "Vitrine não encontrada.");
    if (current.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()) {
      throw new AuthError(
        409,
        "A vitrine foi alterada após a prévia carregada. Atualize a moderação antes de decidir.",
      );
    }
    if (current.reviewStatus === input.status) {
      throw new AuthError(
        409,
        "Esta versão da vitrine já foi moderada. Atualize a fila antes de decidir novamente.",
      );
    }
    const [profile] = await tx
      .update(supplierPublicProfiles)
      .set({
        reviewStatus: input.status,
        reviewNote: input.reason ?? null,
        reviewedAt: new Date(),
        reviewedByUserId: actor.userId,
      })
      .where(eq(supplierPublicProfiles.organizationId, organizationId))
      .returning({
        organizationId: supplierPublicProfiles.organizationId,
        reviewStatus: supplierPublicProfiles.reviewStatus,
      });
    await recordAuditEvent(tx, {
      organizationId,
      actorUserId: actor.userId,
      action:
        input.status === "APPROVED"
          ? "supplier_public_profile.approved"
          : "supplier_public_profile.rejected",
      entityType: "supplier_public_profile",
      entityId: organizationId,
      outcome: "SUCCESS",
      source: "ADMIN",
      correlationId,
      ip,
      metadata: {
        from: current.reviewStatus,
        to: input.status,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });
    return { ...profile, changed: true };
  });
}

export async function getPublicSupplierShowcase(
  db: Database,
  rawSlug: string,
  options: { includeUnpublished?: boolean } = {},
): Promise<SupplierShowcase | null> {
  const slug = rawSlug.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
  const [row] = await db
    .select({
      profile: supplierPublicProfiles,
      organizationStatus: organizations.status,
      organizationIsSupplier: organizations.isSupplier,
    })
    .from(supplierPublicProfiles)
    .innerJoin(
      organizations,
      eq(supplierPublicProfiles.organizationId, organizations.id),
    )
    .where(eq(supplierPublicProfiles.slug, slug))
    .limit(1);
  if (
    !row ||
    (!options.includeUnpublished &&
      (!row.profile.published || row.profile.reviewStatus !== "APPROVED"))
  ) {
    return null;
  }
  if (
    !options.includeUnpublished &&
    (row.organizationStatus !== "ACTIVE" || !row.organizationIsSupplier)
  ) {
    return null;
  }
  if (!row.organizationIsSupplier) return null;
  const [coverage, offers] = await Promise.all([
    listCoverage(db, row.profile.organizationId),
    listOffers(db, {
      supplierOrganizationId: row.profile.organizationId,
      activeOnly: true,
    }),
  ]);
  return buildSupplierShowcase({
    profile: row.profile,
    coverage,
    offers: offers.map(toShowcaseOffer),
  });
}
