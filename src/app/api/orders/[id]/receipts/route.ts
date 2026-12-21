import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { orderReceiptInput } from "@/modules/orders/input";
import {
  readOrderReceipts,
  recordOrderReceipt,
} from "@/modules/orders/receipts";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId, sideInput } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return respond(async (correlationId) => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    const data = await readOrderReceipts(
      await requireSession({ request, correlationId }),
      side.data,
      requestId((await params).id),
    );
    return json(data);
  }, request);
}

export const POST = limitRoute(
  "POST /api/orders/[id]/receipts",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const input = await readInput(request, orderReceiptInput);
      const result = await recordOrderReceipt(
        identity,
        requestId((await params).id),
        input,
        correlationId,
      );
      return json(result, result.replayed ? 200 : 201);
    }, request),
);
