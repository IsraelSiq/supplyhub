import { and, eq } from "drizzle-orm";
import { memberships, organizations } from "@/db/schema";
import {
  AuthError,
  SUSPENDED_ORGANIZATION_MESSAGE,
} from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import type { Viewer } from "@/modules/auth-orgs/viewer";

function canWriteWorkflow(role: Viewer["role"], side: "buyer" | "supplier") {
  return [
    "OWNER",
    "ADMIN",
    side === "buyer" ? "BUYER_AGENT" : "SALES_AGENT",
  ].includes(role);
}

export function canRequestQuote(viewer: Viewer | null): viewer is Viewer {
  return Boolean(
    viewer?.isBuyer &&
    viewer.organizationStatus !== "SUSPENDED" &&
    canWriteWorkflow(viewer.role, "buyer"),
  );
}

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
      ),
    );
  if (actor?.company.status === "SUSPENDED") {
    throw new AuthError(
      403,
      SUSPENDED_ORGANIZATION_MESSAGE,
      "ORGANIZATION_SUSPENDED",
    );
  }
  const hasSide =
    side === "buyer" ? actor?.company.isBuyer : actor?.company.isSupplier;
  if (!actor || !hasSide || (write && !canWriteWorkflow(actor.role, side)))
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
