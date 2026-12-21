import {
  reviewAiSuggestion,
  reviewAiSuggestionInput,
} from "@/modules/ai-governance";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import { requestId } from "@/modules/rfq/http";

export const POST = limitRoute(
  "POST /api/ai/suggestions/[id]/review",
  function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const { id } = await context.params;
      return json(
        await reviewAiSuggestion(
          await requireSession({ request, correlationId }),
          requestId(id),
          await readInput(request, reviewAiSuggestionInput),
          correlationId,
        ),
      );
    }, request);
  },
);
