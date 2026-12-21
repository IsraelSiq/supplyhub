import {
  assertSameOrigin,
  json,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { convertRequisitionToRfq } from "@/modules/requisitions";
import { requestId } from "@/modules/rfq/http";

export const POST = limitRoute(
  "POST /api/requisitions/[id]/convert",
  function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      const result = await convertRequisitionToRfq(
        await requireSession({ request, correlationId }),
        requestId(id),
        correlationId,
      );
      return json(result, result.idempotent ? 200 : 201);
    }, request);
  },
);
