import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  decideRequisition,
  requisitionDecisionInput,
} from "@/modules/requisitions";
import { requestId } from "@/modules/rfq/http";

export const POST = limitRoute(
  "POST /api/requisitions/[id]/decision",
  function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      return json(
        await decideRequisition(
          await requireSession({ request, correlationId }),
          requestId(id),
          await readInput(request, requisitionDecisionInput),
          correlationId,
        ),
      );
    }, request);
  },
);
