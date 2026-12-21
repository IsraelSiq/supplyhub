import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { checkout } from "@/modules/orders/service";
import { awardInput, requestId } from "@/modules/rfq/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const POST = limitRoute(
  "POST /api/rfqs/[id]/checkout",
  function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const { mode, expected } = await readInput(request, awardInput);
      return json(
        {
          orders: await checkout(
            identity,
            requestId((await params).id),
            mode,
            expected,
            correlationId,
          ),
        },
        201,
      );
    }, request);
  },
);
