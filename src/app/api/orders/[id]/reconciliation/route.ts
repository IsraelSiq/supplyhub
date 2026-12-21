import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import {
  addAttachedFiscalDocument,
  assertFiscalUpload,
  decideFiscalReconciliation,
  fiscalDecisionInput,
  importNfe,
  readFiscalReconciliation,
} from "@/modules/orders/fiscal";
import { fiscalScope, withFiscalStorage } from "@/modules/orders/fiscal-http";
import { attachedFiscalInput, MAX_NFE_BYTES } from "@/modules/orders/nfe";
import { limitRoute } from "@/modules/platform/rate-limit";
import { readAttachmentFile } from "@/modules/rfq/negotiation-http";
import { getConfiguredStorageMaxBytes } from "@/modules/storage";

type Context = { params: Promise<{ id: string }> };
const MAX_ATTACHMENT_JSON_BYTES = 1024 * 1024;

export function GET(request: Request, { params }: Context) {
  return respond(async (correlationId) => {
    const scope = await fiscalScope(request, (await params).id, correlationId);
    return json(await readFiscalReconciliation(scope));
  }, request);
}

export const POST = limitRoute(
  "POST /api/orders/[id]/reconciliation",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const scope = await fiscalScope(
        request,
        (await params).id,
        correlationId,
      );
      await assertFiscalUpload(scope);
      const mime = request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase();
      if (mime === "application/json") {
        const { attachmentId, fields } = await readInput(
          request,
          attachedFiscalInput,
          MAX_ATTACHMENT_JSON_BYTES,
        );
        return json(
          await addAttachedFiscalDocument(
            scope,
            attachmentId,
            fields,
            correlationId,
          ),
          201,
        );
      }
      if (mime !== "application/xml" && mime !== "text/xml") {
        throw new AuthError(
          415,
          "Envie um XML de NF-e ou vincule um anexo fiscal.",
        );
      }
      const file = await readAttachmentFile(
        request,
        Math.min(MAX_NFE_BYTES, getConfiguredStorageMaxBytes()),
      );
      return json(
        await withFiscalStorage(() => importNfe(scope, file, correlationId)),
        201,
      );
    }, request),
);

export const PATCH = limitRoute(
  "PATCH /api/orders/[id]/reconciliation",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const scope = await fiscalScope(
        request,
        (await params).id,
        correlationId,
      );
      const input = await readInput(request, fiscalDecisionInput);
      return json(
        await decideFiscalReconciliation(scope, input, correlationId),
        201,
      );
    }, request),
);
