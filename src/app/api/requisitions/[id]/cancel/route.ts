import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  cancelRequisition,
  cancelRequisitionInput,
} from "@/modules/requisitions";
import { requestId } from "@/modules/rfq/http";

export const POST = limitRoute(
  "POST /api/requisitions/[id]/cancel",
  function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      const raw = await request.text();
      const body = raw.trim()
        ? await readInput(
            new Request(request.url, {
              method: request.method,
              headers: request.headers,
              body: raw,
            }),
            cancelRequisitionInput,
          )
        : { reason: undefined };
      return json(
        await cancelRequisition(
          await requireSession({ request, correlationId }),
          requestId(id),
          body,
          correlationId,
        ),
      );
    }, request);
  },
);
