import { NextResponse } from "next/server";
import { respond } from "@/modules/auth-orgs/http";
import { downloadNfe } from "@/modules/orders/fiscal";
import { fiscalScope, withFiscalStorage } from "@/modules/orders/fiscal-http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string; documentId: string }> };

export const GET = limitRoute(
  "GET /api/orders/[id]/reconciliation/documents/[documentId]",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      const { id, documentId } = await params;
      const scope = await fiscalScope(request, id, correlationId);
      const response = await withFiscalStorage(() =>
        downloadNfe(scope, requestId(documentId), correlationId),
      );
      return new NextResponse(response.body, {
        status: response.status,
        headers: response.headers,
      });
    }, request),
);
