import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { sendInput } from "@/modules/rfq/input";
import { listRfqs, sendRfq } from "@/modules/rfq/service";
import { limitRoute } from "@/modules/platform/rate-limit";

export function GET(request: Request) {
  return respond(
    async (correlationId) =>
      json({
        rfqs: await listRfqs(await requireSession({ request, correlationId })),
      }),
    request,
  );
}
export const POST = limitRoute(
  "POST /api/rfqs",
  function POST(request: Request) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      return json(
        await sendRfq(
          await requireSession({ request, correlationId }),
          await readInput(request, sendInput),
          correlationId,
        ),
        201,
      );
    }, request);
  },
);
