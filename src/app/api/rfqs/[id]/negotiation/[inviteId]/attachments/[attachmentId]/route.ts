import { NextResponse } from "next/server";
import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  respond,
  sessionFromCookie,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";
import { negotiationPath } from "@/modules/rfq/negotiation";
import {
  auditAttachment,
  authorizeAttachmentDownload,
  downloadNegotiationAttachment,
} from "@/modules/rfq/negotiation-attachments";
import {
  attachmentLink,
  validAttachmentLink,
} from "@/modules/rfq/negotiation-download-link";
import { withAttachmentAudit } from "@/modules/rfq/negotiation-http";

type Context = {
  params: Promise<{ id: string; inviteId: string; attachmentId: string }>;
};

export const GET = limitRoute(
  "GET /api/rfqs/[id]/negotiation/[inviteId]/attachments/[attachmentId]",
  (request: Request, context: Context) =>
    respond(async (correlationId) => {
      const id = requestId((await context.params).attachmentId);
      return withAttachmentAudit(
        "download",
        correlationId,
        context,
        request,
        async (access) => {
          const session = await sessionFromCookie();
          const path = `${negotiationPath(access)}/attachments/${id}`;
          if (
            !session ||
            !validAttachmentLink(
              session,
              path,
              new URL(request.url).searchParams,
            )
          )
            throw new AuthError(404, "Anexo não encontrado.");
          const response = await downloadNegotiationAttachment(access, id);
          await auditAttachment(
            access,
            "download",
            "SUCCESS",
            correlationId,
            id,
          );
          return new NextResponse(response.body, { headers: response.headers });
        },
        id,
      );
    }, request),
);

export const POST = limitRoute(
  "POST /api/rfqs/[id]/negotiation/[inviteId]/attachments/[attachmentId]",
  (request: Request, context: Context) =>
    respond(async (correlationId) => {
      const id = requestId((await context.params).attachmentId);
      return withAttachmentAudit(
        "link",
        correlationId,
        context,
        request,
        async (access) => {
          assertSameOrigin(request);
          const session = await sessionFromCookie();
          if (!session) throw new AuthError(401, "Faça login para continuar.");
          await authorizeAttachmentDownload(access, id);
          const path = `${negotiationPath(access)}/attachments/${id}`;
          return json({ url: attachmentLink(session, path) });
        },
        id,
      );
    }, request),
);
