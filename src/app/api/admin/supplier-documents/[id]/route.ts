import { NextResponse } from "next/server";
import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import {
  downloadSupplierDocument,
  reviewSupplierDocument,
  reviewSupplierDocumentSchema,
  supplierDocumentId,
} from "@/modules/compliance/supplier-documents";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, context: Context) {
  return respond(async (correlationId) => {
    const admin = await requirePlatformAdmin({ request, correlationId });
    const id = supplierDocumentId.safeParse((await context.params).id);
    if (!id.success) throw new AuthError(404, "Documento não encontrado.");
    const file = await downloadSupplierDocument(admin, id.data, true);
    return new NextResponse(file.body, { headers: file.headers });
  }, request);
}

export function PATCH(request: Request, context: Context) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const admin = await requirePlatformAdmin({ request, correlationId });
    const id = supplierDocumentId.safeParse((await context.params).id);
    if (!id.success) throw new AuthError(404, "Documento não encontrado.");
    const input = await readInput(request, reviewSupplierDocumentSchema);
    return json({
      document: await reviewSupplierDocument(admin, id.data, input),
    });
  }, request);
}
