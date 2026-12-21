import { NextResponse } from "next/server";
import { AuthError } from "@/modules/auth-orgs/errors";
import { respond } from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  downloadSupplierDocument,
  supplierDocumentId,
} from "@/modules/compliance/supplier-documents";

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    const viewer = await requireViewer({ request, correlationId });
    const id = supplierDocumentId.safeParse((await context.params).id);
    if (!id.success) throw new AuthError(404, "Documento não encontrado.");
    const file = await downloadSupplierDocument(viewer, id.data);
    return new NextResponse(file.body, { headers: file.headers });
  }, request);
}
