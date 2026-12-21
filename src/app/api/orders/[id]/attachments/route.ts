import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import {
  listOrderAttachments,
  uploadOrderAttachment,
} from "@/modules/orders/attachments";
import { orderAttachmentMetaInput } from "@/modules/orders/input";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId, sideInput } from "@/modules/rfq/http";
import { readAttachmentFile } from "@/modules/rfq/negotiation-http";
import { StorageError } from "@/modules/storage";
import { defaultMaxBytes } from "@/modules/storage/service";

type Context = { params: Promise<{ id: string }> };

async function readUploadPayload(request: Request) {
  const url = new URL(request.url);
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.toLowerCase().includes("multipart/form-data")) {
    const contentLength = Number(request.headers.get("content-length"));
    if (
      Number.isFinite(contentLength) &&
      contentLength > defaultMaxBytes + 64 * 1024
    ) {
      throw new AuthError(413, "Arquivo muito grande.");
    }
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      throw new AuthError(400, "Envie um arquivo.");
    }
    const rawMeta = {
      side:
        formData.get("side")?.toString() ??
        url.searchParams.get("side") ??
        undefined,
      kind:
        formData.get("kind")?.toString() ??
        url.searchParams.get("kind") ??
        undefined,
      label:
        formData.get("label")?.toString() ||
        url.searchParams.get("label") ||
        undefined,
      eventId:
        formData.get("eventId")?.toString() ||
        url.searchParams.get("eventId") ||
        undefined,
      receiptId:
        formData.get("receiptId")?.toString() ||
        url.searchParams.get("receiptId") ||
        undefined,
    };
    const meta = orderAttachmentMetaInput.safeParse(rawMeta);
    if (!meta.success) {
      throw new AuthError(400, "Metadados do anexo inválidos.");
    }
    return { meta: meta.data, file };
  }

  const meta = orderAttachmentMetaInput.safeParse({
    side: url.searchParams.get("side") ?? undefined,
    kind: url.searchParams.get("kind") ?? undefined,
    label: url.searchParams.get("label") || undefined,
    eventId: url.searchParams.get("eventId") || undefined,
    receiptId: url.searchParams.get("receiptId") || undefined,
  });
  if (!meta.success) {
    throw new AuthError(400, "Metadados do anexo inválidos.");
  }
  return { meta: meta.data, file: await readAttachmentFile(request) };
}

export function GET(request: Request, { params }: Context) {
  return respond(async (correlationId) => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    const attachments = await listOrderAttachments(
      await requireSession({ request, correlationId }),
      side.data,
      requestId((await params).id),
    );
    return json({ attachments });
  }, request);
}

export const POST = limitRoute(
  "POST /api/orders/[id]/attachments",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const orderId = requestId((await params).id);
      const { meta, file } = await readUploadPayload(request);
      try {
        const attachment = await uploadOrderAttachment(
          identity,
          meta.side,
          orderId,
          {
            kind: meta.kind,
            label: meta.label,
            eventId: meta.eventId,
            receiptId: meta.receiptId,
          },
          file,
          correlationId,
        );
        return json(attachment, 201);
      } catch (error) {
        if (error instanceof StorageError) {
          throw new AuthError(error.status, error.message);
        }
        throw error;
      }
    }, request),
);
