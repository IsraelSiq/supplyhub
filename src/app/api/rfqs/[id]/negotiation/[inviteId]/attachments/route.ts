import { assertSameOrigin, json, respond } from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";
import {
  authorizeAttachmentUpload,
  uploadNegotiationAttachment,
} from "@/modules/rfq/negotiation-attachments";
import {
  readAttachmentFile,
  withAttachmentAudit,
  type NegotiationContext,
} from "@/modules/rfq/negotiation-http";

export const POST = limitRoute(
  "POST /api/rfqs/[id]/negotiation/[inviteId]/attachments",
  (request: Request, context: NegotiationContext) =>
    respond(
      (correlationId) =>
        withAttachmentAudit(
          "upload",
          correlationId,
          context,
          request,
          async (access) => {
            assertSameOrigin(request);
            const target = new URL(request.url).searchParams.get("eventId");
            const eventId = target === null ? null : requestId(target);
            await authorizeAttachmentUpload(access, eventId);
            return json(
              await uploadNegotiationAttachment(
                access,
                eventId,
                await readAttachmentFile(request),
                correlationId,
              ),
              201,
            );
          },
        ),
      request,
    ),
);
