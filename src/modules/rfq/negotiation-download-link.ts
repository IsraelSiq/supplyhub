import { createHmac, timingSafeEqual } from "node:crypto";

const lifetimeMs = 5 * 60 * 1000;

function signature(session: string, path: string, expires: number) {
  return createHmac("sha256", session)
    .update(JSON.stringify(["rfq-attachment-v1", path, expires]))
    .digest("hex");
}

export function attachmentLink(
  session: string,
  path: string,
  now = Date.now(),
) {
  const expires = now + lifetimeMs;
  return `${path}?expires=${expires}&signature=${signature(session, path, expires)}`;
}

export function validAttachmentLink(
  session: string,
  path: string,
  params: URLSearchParams,
  now = Date.now(),
) {
  const expires = Number(params.get("expires"));
  const provided = params.get("signature");
  if (
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    expires > now + lifetimeMs ||
    !provided ||
    !/^[a-f0-9]{64}$/.test(provided)
  )
    return false;
  return timingSafeEqual(
    Buffer.from(provided, "hex"),
    Buffer.from(signature(session, path, expires), "hex"),
  );
}
