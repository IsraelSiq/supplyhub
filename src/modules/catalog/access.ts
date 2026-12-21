import type { MembershipRole } from "@/modules/auth-orgs/rbac";
import {
  currentViewer,
  requirePlatformAdmin,
  requireViewer,
  type Viewer,
} from "@/modules/auth-orgs/viewer";
import { CatalogError } from "./errors";

export const CATALOG_WRITE_ROLES: readonly MembershipRole[] = [
  "OWNER",
  "ADMIN",
  "SALES_AGENT",
];

export function canManageSupplierCatalog(viewer: Viewer | null) {
  return Boolean(
    viewer?.isSupplier && CATALOG_WRITE_ROLES.includes(viewer.role),
  );
}

export {
  currentViewer as optionalCatalogViewer,
  requirePlatformAdmin as requireCatalogAdmin,
  requireViewer as requireCatalogViewer,
};

export async function requireSupplierCatalogReadAccess(context?: {
  request?: Request;
  correlationId?: string;
}): Promise<Viewer> {
  const viewer = await requireViewer(context);
  if (!viewer.isSupplier) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas empresas fornecedoras podem exportar o próprio catálogo.",
      403,
    );
  }
  return viewer;
}

export async function requireSupplierCatalogAccess(context?: {
  request?: Request;
  correlationId?: string;
}): Promise<Viewer> {
  const viewer = await requireViewer(context);
  if (!viewer.isSupplier) {
    throw new CatalogError(
      "FORBIDDEN",
      "Apenas empresas fornecedoras podem gerenciar ofertas.",
      403,
    );
  }
  if (!CATALOG_WRITE_ROLES.includes(viewer.role)) {
    throw new CatalogError(
      "FORBIDDEN",
      "Seu papel na empresa não permite gerenciar o catálogo.",
      403,
    );
  }
  return viewer;
}

export function resolveSupplierOrganizationId(
  viewer: Viewer,
  requested: unknown,
): string {
  if (
    requested !== undefined &&
    requested !== null &&
    requested !== "" &&
    requested !== viewer.organizationId
  ) {
    throw new CatalogError(
      "FORBIDDEN",
      "Você só pode gerenciar ofertas da sua própria empresa.",
      403,
    );
  }
  return viewer.organizationId;
}
