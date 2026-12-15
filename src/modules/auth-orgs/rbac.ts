import type { membershipRole } from "@/db/schema";

export type MembershipRole = (typeof membershipRole.enumValues)[number];
export type CompanyPermission = "company:read" | "company:write";

const permissions: Record<MembershipRole, readonly CompanyPermission[]> = {
  OWNER: ["company:read", "company:write"],
  ADMIN: ["company:read", "company:write"],
  BUYER_AGENT: ["company:read"],
  SALES_AGENT: ["company:read"],
  VIEWER: ["company:read"],
};

export function hasPermission(
  role: MembershipRole,
  permission: CompanyPermission,
) {
  return permissions[role].includes(permission);
}
