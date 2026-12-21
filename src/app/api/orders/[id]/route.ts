import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { orderStatusTransitionInput } from "@/modules/orders/input";
import { readOrders, updateOrderStatus } from "@/modules/orders/service";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId, sideInput } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return respond(async (correlationId) => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    const [order] = await readOrders(
      await requireSession({ request, correlationId }),
      side.data,
      requestId((await params).id),
    );
    return json(order);
  }, request);
}

export const PATCH = limitRoute(
  "PATCH /api/orders/[id]",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const { status, side, reason, idempotencyKey } = await readInput(
        request,
        orderStatusTransitionInput,
      );
      return json(
        await updateOrderStatus(
          identity,
          requestId((await params).id),
          status,
          correlationId,
          { side, reason, idempotencyKey },
        ),
      );
    }, request),
);
