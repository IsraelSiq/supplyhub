import {
  assertSameOrigin,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { readNegotiation, writeNegotiation } from "@/modules/rfq/negotiation";
import {
  requireNegotiationAccess,
  type NegotiationContext,
} from "@/modules/rfq/negotiation-http";
import { negotiationInput } from "@/modules/rfq/negotiation-input";

export const GET = limitRoute(
  "GET /api/rfqs/[id]/negotiation/[inviteId]",
  (request: Request, context: NegotiationContext) =>
    respond(
      async (correlationId) =>
        json(
          await readNegotiation(
            await requireNegotiationAccess(context, request, correlationId),
          ),
        ),
      request,
    ),
);

export const POST = limitRoute(
  "POST /api/rfqs/[id]/negotiation/[inviteId]",
  (request: Request, context: NegotiationContext) =>
    respond(async (correlationId) => {
      assertSameOrigin(request);
      const access = await requireNegotiationAccess(
        context,
        request,
        correlationId,
      );
      return json(
        await writeNegotiation(
          access,
          await readInput(request, negotiationInput),
          correlationId,
        ),
        201,
      );
    }, request),
);
