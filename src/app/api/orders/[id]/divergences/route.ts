import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { orderDivergenceInput } from "@/modules/orders/input";
import { reportOrderDivergence } from "@/modules/orders/receipts";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string }> };

export const POST = limitRoute(
  "POST /api/orders/[id]/divergences",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const input = await readInput(request, orderDivergenceInput);
      const divergence = await reportOrderDivergence(
        identity,
        requestId((await params).id),
        input,
        correlationId,
      );
      return json(divergence, 201);
    }, request),
);
