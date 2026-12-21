import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { memberships, organizations, users } from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError, SUSPENDED_ORGANIZATION_MESSAGE } from "./errors";
import { getClientIp, sessionFromCookie } from "./http";
import type { MembershipRole } from "./rbac";
import { getSession, getSessionStatus, type TenantIdentity } from "./session";

export type Viewer = {
  userId: string;
  userName: string;
  email: string;
  isPlatformAdmin: boolean;
  organizationId: string;
  organizationName: string;
  organizationStatus: (typeof organizations.$inferSelect)["status"];
  isBuyer: boolean;
  isSupplier: boolean;
  role: MembershipRole;
};

export async function getViewer(
  identity: TenantIdentity,
): Promise<Viewer | null> {
  const [row] = await getDb()
    .select({
      userId: users.id,
      userName: users.name,
      email: users.email,
      anonymizedAt: users.anonymizedAt,
      platformRole: users.platformRole,
      organizationId: organizations.id,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
      organizationStatus: organizations.status,
      isBuyer: organizations.isBuyer,
      isSupplier: organizations.isSupplier,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, identity.organizationId),
        eq(memberships.userId, identity.userId),
      ),
    );
  if (
    !row ||
    row.anonymizedAt !== null ||
    row.organizationStatus === "SUSPENDED"
  ) {
    return null;
  }
  const { platformRole, legalName, tradeName, ...rest } = row;
  const { anonymizedAt: anonymized, ...viewer } = rest;
  void anonymized;
  return {
    ...viewer,
    isPlatformAdmin: platformRole === "PLATFORM_ADMIN",
    organizationName: tradeName || legalName,
  };
}

export async function currentViewer(): Promise<Viewer | null> {
  const identity = await getSession(await sessionFromCookie());
  return identity ? getViewer(identity) : null;
}

export async function requireViewer(context?: {
  request?: Request;
  correlationId?: string;
}): Promise<Viewer> {
  const state = await getSessionStatus(await sessionFromCookie());
  if (state.status === "suspended") {
    await recordAuditEvent(getDb(), {
      organizationId: state.identity.organizationId,
      actorUserId: state.identity.userId,
      action: "auth.session.blocked",
      entityType: "organization",
      entityId: state.identity.organizationId,
      outcome: "DENIED",
      source: "AUTH",
      correlationId:
        context?.correlationId ??
        context?.request?.headers.get("x-correlation-id"),
      ip: context?.request ? getClientIp(context.request) : null,
      metadata: { reason: "organization_suspended" },
    });
    throw new AuthError(
      403,
      SUSPENDED_ORGANIZATION_MESSAGE,
      "ORGANIZATION_SUSPENDED",
    );
  }
  if (state.status === "revoked") {
    throw new AuthError(
      401,
      "Sua sessão foi encerrada. Faça login novamente para continuar.",
    );
  }
  if (state.status !== "active") {
    throw new AuthError(401, "Faça login para continuar.");
  }
  const viewer = await getViewer(state.identity);
  if (!viewer) throw new AuthError(401, "Faça login para continuar.");
  return viewer;
}

export async function requirePlatformAdmin(context?: {
  request?: Request;
  correlationId?: string;
}): Promise<Viewer> {
  const viewer = await requireViewer(context);
  if (!viewer.isPlatformAdmin) {
    throw new AuthError(403, "Acesso restrito à administração da plataforma.");
  }
  return viewer;
}
