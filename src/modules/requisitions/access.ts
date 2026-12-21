import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  memberships,
  organizations,
  purchaseRequisitionEvents,
  users,
} from "@/db/schema";
import {
  AuthError,
  SUSPENDED_ORGANIZATION_MESSAGE,
} from "@/modules/auth-orgs/errors";
import type { MembershipRole } from "@/modules/auth-orgs/rbac";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import type { Viewer } from "@/modules/auth-orgs/viewer";

const WRITE_ROLES: readonly MembershipRole[] = [
  "OWNER",
  "ADMIN",
  "BUYER_AGENT",
];

const APPROVAL_ROLES: readonly MembershipRole[] = ["OWNER", "ADMIN"];

export function canWriteRequisitionRole(role: MembershipRole) {
  return WRITE_ROLES.includes(role);
}

export function canApproveRequisitionRole(role: MembershipRole) {
  return APPROVAL_ROLES.includes(role);
}

export function canCreateRequisition(viewer: Viewer | null): viewer is Viewer {
  return Boolean(
    viewer?.isBuyer &&
    viewer.organizationStatus !== "SUSPENDED" &&
    canWriteRequisitionRole(viewer.role),
  );
}

export async function requisitionActor(
  tx: Transaction,
  identity: TenantIdentity,
  mode: "read" | "write" | "approve" = "read",
) {
  const [actor] = await tx
    .select({
      company: organizations,
      role: memberships.role,
      userName: users.name,
      userEmail: users.email,
      anonymizedAt: users.anonymizedAt,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, identity.organizationId),
        eq(memberships.userId, identity.userId),
      ),
    );

  if (!actor || actor.anonymizedAt) {
    throw new AuthError(401, "Sessão inválida.");
  }
  if (actor.company.status === "SUSPENDED") {
    throw new AuthError(
      403,
      SUSPENDED_ORGANIZATION_MESSAGE,
      "ORGANIZATION_SUSPENDED",
    );
  }
  if (!actor.company.isBuyer) {
    throw new AuthError(
      403,
      "Apenas empresas compradoras podem acessar requisições de compra.",
    );
  }
  if (mode === "write" && !canWriteRequisitionRole(actor.role)) {
    throw new AuthError(
      403,
      "Seu perfil não tem permissão para criar ou alterar requisições de compra.",
    );
  }
  if (mode === "approve" && !canApproveRequisitionRole(actor.role)) {
    throw new AuthError(
      403,
      "Apenas proprietários e administradores podem aprovar ou rejeitar requisições.",
    );
  }
  return actor;
}

/**
 * Segregation of duties: anyone who created, edited, or submitted a
 * requisition cannot approve it while another active approver is independent
 * of its content. An OWNER may override only when no independent approver
 * exists, preventing solo accounts and small approver groups from deadlocking.
 */
export async function checkSelfApprovalAllowed(
  tx: Transaction,
  organizationId: string,
  requisitionId: string,
  actorUserId: string,
  actorRole: MembershipRole,
  requesterUserId: string,
): Promise<{ allowed: boolean; soloOwnerOverride: boolean }> {
  const contentEventTypes = ["CREATED", "UPDATED", "SUBMITTED"] as const;
  let actorAuthoredContent = actorUserId === requesterUserId;
  if (!actorAuthoredContent) {
    const [authored] = await tx
      .select({ id: purchaseRequisitionEvents.id })
      .from(purchaseRequisitionEvents)
      .where(
        and(
          eq(purchaseRequisitionEvents.requisitionId, requisitionId),
          eq(purchaseRequisitionEvents.actorUserId, actorUserId),
          inArray(purchaseRequisitionEvents.eventType, [...contentEventTypes]),
        ),
      )
      .limit(1);
    actorAuthoredContent = Boolean(authored);
  }
  if (!actorAuthoredContent) {
    return { allowed: true, soloOwnerOverride: false };
  }
  if (actorRole !== "OWNER") {
    return { allowed: false, soloOwnerOverride: false };
  }

  const approvers = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        inArray(memberships.role, ["OWNER", "ADMIN"]),
        isNull(users.anonymizedAt),
      ),
    );
  const otherApproverIds = approvers
    .map(({ userId }) => userId)
    .filter((userId) => userId !== actorUserId);
  if (!otherApproverIds.length) {
    return { allowed: true, soloOwnerOverride: true };
  }

  const authoredEvents = await tx
    .select({ actorUserId: purchaseRequisitionEvents.actorUserId })
    .from(purchaseRequisitionEvents)
    .where(
      and(
        eq(purchaseRequisitionEvents.requisitionId, requisitionId),
        inArray(purchaseRequisitionEvents.actorUserId, otherApproverIds),
        inArray(purchaseRequisitionEvents.eventType, [...contentEventTypes]),
      ),
    );
  const authoredApproverIds = new Set(
    authoredEvents
      .map(({ actorUserId: authorId }) => authorId)
      .filter((authorId): authorId is string => Boolean(authorId)),
  );
  const hasIndependentApprover = otherApproverIds.some(
    (userId) => userId !== requesterUserId && !authoredApproverIds.has(userId),
  );
  const override = !hasIndependentApprover;
  return { allowed: override, soloOwnerOverride: override };
}
