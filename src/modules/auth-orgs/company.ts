import { asc, eq } from "drizzle-orm";
import {
  organizationAddresses,
  organizations,
  supplierCoverageAreas,
} from "@/db/schema";
import { AuthError, isUniqueViolation } from "./errors";
import { hasPermission } from "./rbac";
import type { TenantIdentity } from "./session";
import { withTenant } from "./tenant";
import { companyFlags, type CompanyInput } from "./validation";

export function getCompany(identity: TenantIdentity) {
  return withTenant(
    identity,
    "company:read",
    async (tx, { organizationId, role }) => {
      const [company] = await tx
        .select({
          cnpj: organizations.cnpj,
          legalName: organizations.legalName,
          tradeName: organizations.tradeName,
          email: organizations.email,
          phone: organizations.phone,
          whatsapp: organizations.whatsapp,
          isBuyer: organizations.isBuyer,
          isSupplier: organizations.isSupplier,
          cep: organizations.cep,
          state: organizations.state,
          city: organizations.city,
          addressLine: organizations.addressLine,
        })
        .from(organizations)
        .where(eq(organizations.id, organizationId));
      if (!company) throw new AuthError(401, "Sessão inválida.");
      const addresses = await tx
        .select({
          label: organizationAddresses.label,
          cep: organizationAddresses.cep,
          state: organizationAddresses.state,
          city: organizationAddresses.city,
          addressLine: organizationAddresses.addressLine,
        })
        .from(organizationAddresses)
        .where(eq(organizationAddresses.organizationId, organizationId))
        .orderBy(
          asc(organizationAddresses.createdAt),
          asc(organizationAddresses.id),
        );
      const coverage = await tx
        .select({
          type: supplierCoverageAreas.type,
          state: supplierCoverageAreas.state,
          city: supplierCoverageAreas.city,
          cepStart: supplierCoverageAreas.cepStart,
          cepEnd: supplierCoverageAreas.cepEnd,
        })
        .from(supplierCoverageAreas)
        .where(eq(supplierCoverageAreas.organizationId, organizationId))
        .orderBy(
          asc(supplierCoverageAreas.createdAt),
          asc(supplierCoverageAreas.id),
        );
      return {
        company,
        addresses,
        coverage,
        canEdit: hasPermission(role, "company:write"),
      };
    },
  );
}

export type CompanyProfile = Awaited<ReturnType<typeof getCompany>>;

export async function updateCompany(
  identity: TenantIdentity,
  input: CompanyInput,
) {
  const { kind, addresses, coverage, ...company } = input;
  try {
    await withTenant(
      identity,
      "company:write",
      async (tx, { organizationId }) => {
        const [updated] = await tx
          .update(organizations)
          .set({ ...company, ...companyFlags(kind) })
          .where(eq(organizations.id, organizationId))
          .returning({ id: organizations.id });
        if (!updated)
          throw new AuthError(
            403,
            "Você não tem permissão para editar a empresa.",
          );

        if (addresses !== undefined) {
          await tx
            .delete(organizationAddresses)
            .where(eq(organizationAddresses.organizationId, organizationId));
          if (addresses.length) {
            await tx
              .insert(organizationAddresses)
              .values(
                addresses.map((address) => ({ ...address, organizationId })),
              );
          }
        }

        await tx
          .delete(supplierCoverageAreas)
          .where(eq(supplierCoverageAreas.organizationId, organizationId));
        if (coverage.length) {
          await tx
            .insert(supplierCoverageAreas)
            .values(coverage.map((area) => ({ ...area, organizationId })));
        }
      },
    );
  } catch (error) {
    if (isUniqueViolation(error))
      throw new AuthError(409, "CNPJ já cadastrado.");
    throw error;
  }
}
