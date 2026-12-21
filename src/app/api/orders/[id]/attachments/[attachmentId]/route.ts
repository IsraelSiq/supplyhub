import { NextResponse } from "next/server";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession, respond } from "@/modules/auth-orgs/http";
import { downloadOrderAttachment } from "@/modules/orders/attachments";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId, sideInput } from "@/modules/rfq/http";
import { StorageError } from "@/modules/storage";

type Context = { params: Promise<{ id: string; attachmentId: string }> };

export const GET = limitRoute(
  "GET /api/orders/[id]/attachments/[attachmentId]",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      const side = sideInput.safeParse(
        new URL(request.url).searchParams.get("side") ?? undefined,
      );
      if (!side.success)
        throw new AuthError(400, "Perfil de pedidos inválido.");
      const identity = await requireSession({ request, correlationId });
      const { id, attachmentId } = await params;
      try {
        const response = await downloadOrderAttachment(
          identity,
          side.data,
          requestId(id),
          requestId(attachmentId),
          correlationId,
        );
        return new NextResponse(response.body, {
          status: response.status,
          headers: response.headers,
        });
      } catch (error) {
        if (error instanceof StorageError) {
          throw new AuthError(error.status, error.message);
        }
        throw error;
      }
    }, request),
);
