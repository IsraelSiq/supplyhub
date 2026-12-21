import { assertSameOrigin, json, respond } from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  listSupplierDocuments,
  uploadSupplierDocument,
} from "@/modules/compliance/supplier-documents";

export function GET(request: Request) {
  return respond(async (correlationId) => {
    const viewer = await requireViewer({ request, correlationId });
    return json({ documents: await listSupplierDocuments(viewer) });
  }, request);
}

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireViewer({ request, correlationId });
    return json(
      { document: await uploadSupplierDocument(viewer, request) },
      201,
    );
  }, request);
}
