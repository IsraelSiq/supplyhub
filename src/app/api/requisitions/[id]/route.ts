import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  getRequisition,
  updateRequisition,
  updateRequisitionInput,
} from "@/modules/requisitions";
import { requestId } from "@/modules/rfq/http";

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    const { id } = await context.params;
    return json(
      await getRequisition(
        await requireSession({ request, correlationId }),
        requestId(id),
      ),
    );
  }, request);
}

export const PATCH = limitRoute(
  "PATCH /api/requisitions/[id]",
  function PATCH(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      return json(
        await updateRequisition(
          await requireSession({ request, correlationId }),
          requestId(id),
          await readInput(request, updateRequisitionInput),
          correlationId,
        ),
      );
    }, request);
  },
);
