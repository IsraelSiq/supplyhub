import { AuthError } from "@/modules/auth-orgs/errors";
import { json, respond } from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import {
  listSupplierDocumentsForReview,
  supplierDocumentId,
} from "@/modules/compliance/supplier-documents";

export function GET(request: Request) {
  return respond(async (correlationId) => {
    const admin = await requirePlatformAdmin({ request, correlationId });
    const organization = supplierDocumentId.safeParse(
      new URL(request.url).searchParams.get("organizationId"),
    );
    if (!organization.success)
      throw new AuthError(400, "Organização inválida.");
    const documents = await listSupplierDocumentsForReview(
      admin,
      organization.data,
    );
    return json({ documents });
  }, request);
}
