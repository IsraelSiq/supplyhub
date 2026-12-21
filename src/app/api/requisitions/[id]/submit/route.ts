import {
  assertSameOrigin,
  json,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { submitRequisition } from "@/modules/requisitions";
import { requestId } from "@/modules/rfq/http";

export const POST = limitRoute(
  "POST /api/requisitions/[id]/submit",
  function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      return json(
        await submitRequisition(
          await requireSession({ request, correlationId }),
          requestId(id),
          correlationId,
        ),
      );
    }, request);
  },
);
