import { and, eq, ne } from "drizzle-orm";
import { memberships, organizations } from "@/db/schema";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";

export async function workflowActor(
  tx: Transaction,
  identity: TenantIdentity,
  side: "buyer" | "supplier",
  write = false,
) {
  const [actor] = await tx
    .select({ company: organizations, role: memberships.role })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, identity.organizationId),
        eq(memberships.userId, identity.userId),
        ne(organizations.status, "SUSPENDED"),
        eq(
          side === "buyer" ? organizations.isBuyer : organizations.isSupplier,
          true,
        ),
      ),
    );
  const agent = side === "buyer" ? "BUYER_AGENT" : "SALES_AGENT";
  if (!actor || (write && !["OWNER", "ADMIN", agent].includes(actor.role)))
    throw new AuthError(
      403,
      "Sua empresa ou perfil não tem permissão para esta ação.",
    );
  return actor.company;
}

export function companyName(company: {
  legalName: string;
  tradeName: string | null;
}) {
  return company.tradeName || company.legalName;
}

export function notFound(): never {
  throw new AuthError(404, "Registro não encontrado.");
}
