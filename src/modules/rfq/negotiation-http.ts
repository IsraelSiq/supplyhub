import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";
import { StorageError } from "@/modules/storage";
import { defaultMaxBytes } from "@/modules/storage/service";
import { requestId } from "./http";
import { auditAttachment } from "./negotiation-attachments";
import type { NegotiationAccess } from "./negotiation";

export type NegotiationContext = {
  params: Promise<{ id: string; inviteId: string }>;
};

export async function requireNegotiationAccess(
  { params }: NegotiationContext,
  request: Request,
  correlationId: string,
): Promise<NegotiationAccess> {
  const identity = await requireSession({ request, correlationId });
  const { id, inviteId } = await params;
  return { identity, rfqId: requestId(id), inviteId: requestId(inviteId) };
}

export async function withAttachmentAudit<T>(
  operation: "upload" | "link" | "download",
  correlationId: string,
  context: NegotiationContext,
  request: Request,
  run: (access: NegotiationAccess) => Promise<T>,
  attachmentId?: string,
) {
  let access: NegotiationAccess | undefined;
  try {
    access = await requireNegotiationAccess(context, request, correlationId);
    return await run(access);
  } catch (error) {
    if (error instanceof AuthError || error instanceof StorageError) {
      await auditAttachment(
        access,
        operation,
        "DENIED",
        correlationId,
        attachmentId,
      );
      if (error instanceof StorageError)
        throw new AuthError(error.status, error.message);
    }
    throw error;
  }
}

export async function readAttachmentFile(
  request: Request,
  maxBytes = defaultMaxBytes,
) {
  let filename: string;
  try {
    filename = decodeURIComponent(
      request.headers.get("x-attachment-name") ?? "",
    );
  } catch {
    throw new AuthError(400, "Nome de arquivo inválido.");
  }
  const reader = request.body?.getReader();
  if (!filename || filename.length > 255 || !reader)
    throw new AuthError(400, "Envie um arquivo.");
  if (Number(request.headers.get("content-length")) > maxBytes) {
    await reader.cancel();
    throw new AuthError(413, "Arquivo muito grande.");
  }
  let size = 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new AuthError(413, "Arquivo muito grande.");
    }
    chunks.push(new Uint8Array(value));
  }
  return new File(chunks, filename);
}
