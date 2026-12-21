import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { resolveOrderDivergenceInput } from "@/modules/orders/input";
import { resolveOrderDivergence } from "@/modules/orders/receipts";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string; divergenceId: string }> };

export const PATCH = limitRoute(
  "PATCH /api/orders/[id]/divergences/[divergenceId]",
  (request: Request, { params }: Context) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const input = await readInput(request, resolveOrderDivergenceInput);
      const { id, divergenceId } = await params;
      const updated = await resolveOrderDivergence(
        identity,
        requestId(id),
        requestId(divergenceId),
        input,
        correlationId,
      );
      return json(updated);
    }, request),
);
