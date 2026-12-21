import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  memberships,
  organizationDocuments,
  organizations,
  supplierOffers,
  supplierPublicProfiles,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import { revokeOrganizationSessions } from "@/modules/auth-orgs/session";
import type { Viewer } from "@/modules/auth-orgs/viewer";

export type OrganizationStatus = (typeof organizations.$inferSelect)["status"];
export type DocumentStatus =
  (typeof organizationDocuments.$inferSelect)["status"];

export const ORGANIZATION_STATUS_LABELS: Record<OrganizationStatus, string> = {
  PENDING: "Aguardando moderação",
  ACTIVE: "Ativa",
  SUSPENDED: "Suspensa",
};

export const moderationInput = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED"]),
  reason: z.string().trim().max(500).optional(),
});
export type ModerationInput = z.infer<typeof moderationInput>;

export type DocumentCounts = Record<DocumentStatus, number>;

export type VerificationStatus = {
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
};

export function verificationStatus(
  status: OrganizationStatus,
  documents: DocumentCounts,
): VerificationStatus {
  if (status === "SUSPENDED") return { label: "Suspensa", tone: "danger" };
  if (status === "PENDING")
    return { label: "Aguardando moderação", tone: "warning" };
  if (documents.PENDING > 0)
    return { label: "Documentos em análise", tone: "warning" };
  if (documents.APPROVED > 0)
    return { label: "Verificada com documentos", tone: "success" };
  if (documents.REJECTED > 0 || documents.EXPIRED > 0)
    return { label: "Documentos recusados ou vencidos", tone: "danger" };
  return { label: "Aprovada sem documentos", tone: "neutral" };
}

export type ModerationRow = {
  id: string;
  publicProfileReviewStatus:
    (typeof supplierPublicProfiles.$inferSelect)["reviewStatus"] | null;
  publicProfileSlug: string | null;
  publicProfileUpdatedAt: string | null;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  isBuyer: boolean;
  isSupplier: boolean;
  status: OrganizationStatus;
  state: string | null;
  city: string | null;
  email: string | null;
  createdAt: Date;
  members: number;
  offers: number;
  documents: DocumentCounts;
  verification: VerificationStatus;
};

const emptyDocuments = (): DocumentCounts => ({
  PENDING: 0,
  APPROVED: 0,
  REJECTED: 0,
  EXPIRED: 0,
});

export async function listOrganizationsForModeration(
  db: Database,
  filters: {
    status?: OrganizationStatus;
    query?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<ModerationRow[]> {
  const conditions: SQL[] = [];
  if (filters.status) conditions.push(eq(organizations.status, filters.status));
  const query = filters.query?.trim();
  if (query) {
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const digits = query.replace(/\D/g, "");
    const matches = [
      ilike(organizations.legalName, pattern),
      ilike(organizations.tradeName, pattern),
    ];
    if (digits) matches.push(ilike(organizations.cnpj, `%${digits}%`));
    conditions.push(or(...matches)!);
  }

  const rows = await db
    .select({
      id: organizations.id,
      publicProfileReviewStatus: supplierPublicProfiles.reviewStatus,
      publicProfileSlug: supplierPublicProfiles.slug,
      publicProfileUpdatedAt: supplierPublicProfiles.updatedAt,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
      cnpj: organizations.cnpj,
      isBuyer: organizations.isBuyer,
      isSupplier: organizations.isSupplier,
      status: organizations.status,
      state: organizations.state,
      city: organizations.city,
      email: organizations.email,
      createdAt: organizations.createdAt,
    })
    .from(organizations)
    .leftJoin(
      supplierPublicProfiles,
      eq(supplierPublicProfiles.organizationId, organizations.id),
    )
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(
      sql`case ${organizations.status} when 'PENDING' then 0 when 'SUSPENDED' then 1 else 2 end`,
      desc(organizations.createdAt),
      organizations.id,
    )
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const count = sql<number>`count(*)::int`;
  const documentStatus = sql<DocumentStatus>`case
    when ${organizationDocuments.retainUntil} is not null
      and ${organizationDocuments.validUntil} < (now() at time zone 'UTC')::date
      then 'EXPIRED'::document_status
    else ${organizationDocuments.status}
  end`;
  const [documentRows, memberRows, offerRows] = await Promise.all([
    db
      .select({
        organizationId: organizationDocuments.organizationId,
        status: documentStatus,
        count,
      })
      .from(organizationDocuments)
      .where(
        and(
          inArray(organizationDocuments.organizationId, ids),
          isNull(organizationDocuments.supersededAt),
        ),
      )
      .groupBy(organizationDocuments.organizationId, documentStatus),
    db
      .select({ organizationId: memberships.organizationId, count })
      .from(memberships)
      .where(inArray(memberships.organizationId, ids))
      .groupBy(memberships.organizationId),
    db
      .select({
        organizationId: supplierOffers.supplierOrganizationId,
        count,
      })
      .from(supplierOffers)
      .where(inArray(supplierOffers.supplierOrganizationId, ids))
      .groupBy(supplierOffers.supplierOrganizationId),
  ]);

  const documents = new Map<string, DocumentCounts>();
  for (const row of documentRows) {
    const counts = documents.get(row.organizationId) ?? emptyDocuments();
    counts[row.status] = row.count;
    documents.set(row.organizationId, counts);
  }
  const members = new Map(memberRows.map((r) => [r.organizationId, r.count]));
  const offers = new Map(offerRows.map((r) => [r.organizationId, r.count]));

  return rows.map((row) => {
    const docs = documents.get(row.id) ?? emptyDocuments();
    return {
      ...row,
      publicProfileUpdatedAt: row.publicProfileUpdatedAt?.toISOString() ?? null,
      members: members.get(row.id) ?? 0,
      offers: offers.get(row.id) ?? 0,
      documents: docs,
      verification: verificationStatus(row.status, docs),
    };
  });
}

export async function moderateOrganization(
  db: Database,
  actor: Viewer,
  rawOrganizationId: string,
  input: ModerationInput,
  ip?: string,
  correlationId?: string,
) {
  if (!z.string().uuid().safeParse(rawOrganizationId).success) {
    throw new AuthError(404, "Empresa não encontrada.");
  }
  const organizationId = rawOrganizationId.toLowerCase();
  if (input.status === "SUSPENDED" && organizationId === actor.organizationId) {
    await recordAuditEvent(db, {
      organizationId,
      actorUserId: actor.userId,
      action: "organization.suspended",
      entityType: "organization",
      entityId: organizationId,
      outcome: "DENIED",
      source: "ADMIN",
      correlationId,
      ip,
      metadata: { reason: "self_suspension_forbidden" },
    });
    throw new AuthError(
      409,
      "Você não pode suspender a empresa da sua própria sessão.",
    );
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: organizations.id, status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .for("update");
    if (!current) throw new AuthError(404, "Empresa não encontrada.");
    if (current.status === input.status) {
      return { id: current.id, status: current.status, changed: false };
    }

    await tx
      .update(organizations)
      .set({ status: input.status })
      .where(eq(organizations.id, organizationId));

    // Also on reactivation: a login racing the suspension may have stored a session after the revocation.
    if (input.status === "SUSPENDED" || current.status === "SUSPENDED") {
      await revokeOrganizationSessions(
        tx,
        organizationId,
        input.status === "SUSPENDED"
          ? "ORGANIZATION_SUSPENDED"
          : "ORGANIZATION_REACTIVATED",
      );
    }

    const action =
      input.status === "SUSPENDED"
        ? "organization.suspended"
        : current.status === "SUSPENDED"
          ? "organization.reactivated"
          : "organization.approved";

    await recordAuditEvent(tx, {
      organizationId,
      actorUserId: actor.userId,
      action,
      entityType: "organization",
      entityId: organizationId,
      outcome: "SUCCESS",
      source: "ADMIN",
      correlationId,
      ip,
      metadata: {
        from: current.status,
        to: input.status,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });

    return { id: current.id, status: input.status, changed: true };
  });
}
