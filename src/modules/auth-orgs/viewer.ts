import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { memberships, organizations, users } from "@/db/schema";
import { AuthError } from "./errors";
import { sessionFromCookie } from "./http";
import type { MembershipRole } from "./rbac";
import { getSession, type TenantIdentity } from "./session";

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
  if (!row || row.organizationStatus === "SUSPENDED") return null;
  const { platformRole, legalName, tradeName, ...viewer } = row;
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

export async function requireViewer(): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!viewer) throw new AuthError(401, "Faça login para continuar.");
  return viewer;
}

export async function requirePlatformAdmin(): Promise<Viewer> {
  const viewer = await requireViewer();
  if (!viewer.isPlatformAdmin) {
    throw new AuthError(403, "Acesso restrito à administração da plataforma.");
  }
  return viewer;
}
