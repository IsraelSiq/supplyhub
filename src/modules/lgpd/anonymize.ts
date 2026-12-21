import "server-only";

import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import {
  authCredentials,
  authLoginAttempts,
  lgpdRequests,
  memberships,
  organizationAddresses,
  organizations,
  privateStorageObjects,
  productPriceSnapshots,
  purchaseOrders,
  supplierCoverageAreas,
  supplierPublicProfiles,
  users,
} from "@/db/schema";
import { AuthError } from "@/modules/auth-orgs/errors";
import {
  revokeOrganizationSessions,
  revokeUserSessions,
  type Transaction,
} from "@/modules/auth-orgs/session";
import { computeFiscalRetainUntil, getLgpdFiscalRetentionDays } from "./policy";

export type InvalidatedStorageObject = {
  id: string;
  key: string;
};

export type UserAnonymizationResult = {
  scope: "USER";
  userId: string;
  anonymizedAt: Date;
  preservedOrderCount: number;
  fiscalRetainUntil: Date | null;
  invalidatedObjects: InvalidatedStorageObject[];
  resolutionNote: string;
};

export type OrganizationAnonymizationResult = {
  scope: "ORGANIZATION";
  organizationId: string;
  anonymizedAt: Date;
  preservedOrderCount: number;
  fiscalRetainUntil: Date | null;
  fiscalIdentityPreserved: boolean;
  invalidatedObjects: InvalidatedStorageObject[];
  resolutionNote: string;
};

async function invalidatePriorExportsInTx(
  tx: Transaction,
  options: { organizationId: string; userId?: string; now: Date },
): Promise<InvalidatedStorageObject[]> {
  const scopeFilter = options.userId
    ? or(
        eq(lgpdRequests.scope, "ORGANIZATION"),
        eq(lgpdRequests.requesterUserId, options.userId),
        eq(lgpdRequests.subjectUserId, options.userId),
      )
    : undefined;

  const matchingRequests = await tx
    .select({
      id: lgpdRequests.id,
      exportObjectId: lgpdRequests.exportObjectId,
    })
    .from(lgpdRequests)
    .where(
      and(
        eq(lgpdRequests.organizationId, options.organizationId),
        isNotNull(lgpdRequests.exportObjectId),
        scopeFilter,
      ),
    );

  const objectIds = matchingRequests
    .map((r) => r.exportObjectId)
    .filter((id): id is string => id !== null);
  if (objectIds.length === 0) return [];

  await tx
    .update(lgpdRequests)
    .set({
      exportObjectId: null,
      exportExpiresAt: options.now,
      updatedAt: options.now,
    })
    .where(
      inArray(
        lgpdRequests.id,
        matchingRequests.map((r) => r.id),
      ),
    );

  // Immediately expire metadata inside the transaction so download is blocked
  // even if physical deletion fails; callers remove metadata only after driver deletion succeeds.
  return tx
    .update(privateStorageObjects)
    .set({ retainUntil: options.now })
    .where(
      and(
        eq(privateStorageObjects.organizationId, options.organizationId),
        inArray(privateStorageObjects.id, objectIds),
      ),
    )
    .returning({
      id: privateStorageObjects.id,
      key: privateStorageObjects.key,
    });
}

function findFiscalRetention(
  orders: Array<{ createdAt: Date }>,
  now: Date,
): {
  preservedOrderCount: number;
  fiscalRetainUntil: Date | null;
  hasActiveFiscalRetention: boolean;
} {
  if (orders.length === 0) {
    return {
      preservedOrderCount: 0,
      fiscalRetainUntil: null,
      hasActiveFiscalRetention: false,
    };
  }
  const latestCreatedAt = orders.reduce(
    (latest, order) => (order.createdAt > latest ? order.createdAt : latest),
    orders[0].createdAt,
  );
  const fiscalRetainUntil = computeFiscalRetainUntil(
    latestCreatedAt,
    getLgpdFiscalRetentionDays(),
  );
  return {
    preservedOrderCount: orders.length,
    fiscalRetainUntil,
    hasActiveFiscalRetention: fiscalRetainUntil.getTime() > now.getTime(),
  };
}

export async function anonymizeUserInTx(
  tx: Transaction,
  userId: string,
  organizationId: string,
  now: Date = new Date(),
): Promise<UserAnonymizationResult> {
  const [user] = await tx
    .select({
      id: users.id,
      email: users.email,
      platformRole: users.platformRole,
      anonymizedAt: users.anonymizedAt,
    })
    .from(users)
    .where(eq(users.id, userId));

  if (!user) {
    throw new AuthError(404, "Titular não encontrado.");
  }
  if (user.platformRole === "PLATFORM_ADMIN") {
    throw new AuthError(
      409,
      "Contas de administração da plataforma não podem ser autoanonimizadas por esta rota.",
    );
  }
  if (user.anonymizedAt) {
    throw new AuthError(409, "Os dados deste titular já foram anonimizados.");
  }

  const managedOrgs = await tx
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, user.id),
        inArray(memberships.role, ["OWNER", "ADMIN"]),
        ne(organizations.status, "SUSPENDED"),
      ),
    );

  for (const managed of managedOrgs) {
    const [otherManager] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, managed.organizationId),
          inArray(memberships.role, ["OWNER", "ADMIN"]),
          ne(memberships.userId, user.id),
          isNull(users.anonymizedAt),
        ),
      )
      .limit(1);
    if (!otherManager) {
      throw new AuthError(
        409,
        "Não é possível anonimizar o único gestor ativo da organização. Transfira a administração para outro usuário ou solicite a anonimização da organização.",
      );
    }
  }

  const orgOrders = await tx
    .select({ createdAt: purchaseOrders.createdAt })
    .from(purchaseOrders)
    .where(
      or(
        eq(purchaseOrders.buyerOrganizationId, organizationId),
        eq(purchaseOrders.supplierOrganizationId, organizationId),
      ),
    );
  const fiscal = findFiscalRetention(orgOrders, now);

  const anonymizedEmail = `anonimizado+${user.id}@anon.supplyhub.invalid`;

  await tx
    .update(users)
    .set({
      name: "Titular anonimizado",
      email: anonymizedEmail,
      phone: null,
      anonymizedAt: now,
      updatedAt: now,
    })
    .where(eq(users.id, user.id));

  await tx.delete(authCredentials).where(eq(authCredentials.userId, user.id));
  const lowerEmail = user.email.toLowerCase();
  const limiterKeyPrefix = `${JSON.stringify([lowerEmail]).slice(0, -1)},`;
  await tx
    .delete(authLoginAttempts)
    .where(
      or(
        sql`lower(${authLoginAttempts.email}) = ${lowerEmail}`,
        sql`left(lower(${authLoginAttempts.email}), ${limiterKeyPrefix.length}) = ${limiterKeyPrefix}`,
      ),
    );
  await revokeUserSessions(tx, user.id, "LGPD_ANONYMIZED");
  const invalidatedObjects = await invalidatePriorExportsInTx(tx, {
    organizationId,
    userId: user.id,
    now,
  });

  const resolutionNote =
    fiscal.preservedOrderCount > 0 && fiscal.fiscalRetainUntil
      ? `Dados pessoais do titular anonimizados e sessões revogadas. ${fiscal.preservedOrderCount} pedido(s) e snapshots fiscais da organização foram preservados de forma imutável até ${fiscal.fiscalRetainUntil.toISOString().slice(0, 10)}.`
      : "Dados pessoais do titular anonimizados, credenciais removidas e sessões revogadas.";

  return {
    scope: "USER",
    userId: user.id,
    anonymizedAt: now,
    preservedOrderCount: fiscal.preservedOrderCount,
    fiscalRetainUntil: fiscal.fiscalRetainUntil,
    invalidatedObjects,
    resolutionNote,
  };
}

export async function anonymizeOrganizationInTx(
  tx: Transaction,
  organizationId: string,
  now: Date = new Date(),
): Promise<OrganizationAnonymizationResult> {
  const [org] = await tx
    .select({
      id: organizations.id,
      legalName: organizations.legalName,
      anonymizedAt: organizations.anonymizedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId));

  if (!org) {
    throw new AuthError(404, "Organização não encontrada.");
  }
  if (org.anonymizedAt) {
    throw new AuthError(
      409,
      "Os dados desta organização já foram anonimizados.",
    );
  }

  const orders = await tx
    .select({ createdAt: purchaseOrders.createdAt })
    .from(purchaseOrders)
    .where(
      or(
        eq(purchaseOrders.buyerOrganizationId, organizationId),
        eq(purchaseOrders.supplierOrganizationId, organizationId),
      ),
    );
  const fiscal = findFiscalRetention(orders, now);

  const shortId = org.id.slice(0, 8);
  const anonymizedCnpj = `ANON${org.id.replace(/-/g, "").slice(0, 10)}`;

  // Preserve legalName and CNPJ when purchase orders are within fiscal retention;
  // always clear mutable contact PII, profile addresses, coverage areas and revoke sessions.
  await tx
    .update(organizations)
    .set({
      ...(fiscal.hasActiveFiscalRetention
        ? {}
        : {
            legalName: `Organização anonimizada ${shortId}`,
            cnpj: anonymizedCnpj,
          }),
      tradeName: "Organização anonimizada",
      email: null,
      phone: null,
      whatsapp: null,
      cep: null,
      city: null,
      addressLine: null,
      status: "SUSPENDED",
      anonymizedAt: now,
      updatedAt: now,
    })
    .where(eq(organizations.id, org.id));

  await tx
    .delete(organizationAddresses)
    .where(eq(organizationAddresses.organizationId, org.id));
  await tx
    .delete(supplierCoverageAreas)
    .where(eq(supplierCoverageAreas.organizationId, org.id));
  await tx
    .delete(supplierPublicProfiles)
    .where(eq(supplierPublicProfiles.organizationId, org.id));

  // Delete public offer price snapshots and non-fiscal own price snapshots on org anonymization.
  // Purchased order price snapshots follow the same fiscal retention rule as purchase_orders.
  await tx
    .delete(productPriceSnapshots)
    .where(
      and(
        eq(productPriceSnapshots.supplierOrganizationId, org.id),
        eq(productPriceSnapshots.visibility, "PUBLIC"),
      ),
    );
  await tx
    .delete(productPriceSnapshots)
    .where(
      fiscal.hasActiveFiscalRetention
        ? and(
            eq(productPriceSnapshots.ownerOrganizationId, org.id),
            ne(productPriceSnapshots.source, "PURCHASED_ORDER"),
          )
        : eq(productPriceSnapshots.ownerOrganizationId, org.id),
    );

  await revokeOrganizationSessions(tx, org.id, "LGPD_ANONYMIZED");
  const invalidatedObjects = await invalidatePriorExportsInTx(tx, {
    organizationId: org.id,
    now,
  });

  const resolutionNote =
    fiscal.hasActiveFiscalRetention && fiscal.fiscalRetainUntil
      ? `Contatos e perfil comercial anonimizados, organização suspensa e sessões revogadas. Razão social, CNPJ e ${fiscal.preservedOrderCount} pedido(s)/snapshots fiscais foram preservados imutáveis por obrigação legal até ${fiscal.fiscalRetainUntil.toISOString().slice(0, 10)}.`
      : "Dados comerciais da organização anonimizados, endereços/cobertura removidos, organização suspensa e sessões revogadas.";

  return {
    scope: "ORGANIZATION",
    organizationId: org.id,
    anonymizedAt: now,
    preservedOrderCount: fiscal.preservedOrderCount,
    fiscalRetainUntil: fiscal.fiscalRetainUntil,
    fiscalIdentityPreserved: fiscal.hasActiveFiscalRetention,
    invalidatedObjects,
    resolutionNote,
  };
}
