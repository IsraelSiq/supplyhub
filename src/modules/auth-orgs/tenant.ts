import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { memberships, organizations } from "@/db/schema";
import { AuthError, SUSPENDED_ORGANIZATION_MESSAGE } from "./errors";
import {
  hasPermission,
  type CompanyPermission,
  type MembershipRole,
} from "./rbac";
import type { TenantIdentity, Transaction } from "./session";

export async function withTenant<T>(
  { organizationId, userId }: TenantIdentity,
  permission: CompanyPermission,
  run: (
    tx: Transaction,
    tenant: TenantIdentity & { role: MembershipRole },
  ) => Promise<T>,
): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE supplyhub_tenant`);
    await tx.execute(sql`
      SELECT set_config('supplyhub.organization_id', ${organizationId}, true),
             set_config('supplyhub.user_id', ${userId}, true)
    `);

    const [{ status }] = await tx.execute<{
      status: (typeof organizations.$inferSelect)["status"] | null;
    }>(sql`SELECT supplyhub_auth.tenant_organization_status() AS status`);
    if (status === "SUSPENDED") {
      throw new AuthError(
        403,
        SUSPENDED_ORGANIZATION_MESSAGE,
        "ORGANIZATION_SUSPENDED",
      );
    }
    const [member] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
        ),
      );
    if (!member) throw new AuthError(401, "Sessão inválida.");
    if (!hasPermission(member.role, permission)) {
      throw new AuthError(403, "Você não tem permissão para editar a empresa.");
    }
    return run(tx, { organizationId, userId, role: member.role });
  });
}
