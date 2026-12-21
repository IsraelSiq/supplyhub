import {
  createAiSuggestion,
  createAiSuggestionInput,
  listAiSuggestions,
  listAiSuggestionsFilter,
} from "@/modules/ai-governance";
import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export function GET(request: Request) {
  return respond(async (correlationId) => {
    const identity = await requireSession({ request, correlationId });
    const url = new URL(request.url);
    const parsed = listAiSuggestionsFilter.safeParse({
      reviewStatus: url.searchParams.get("reviewStatus") || undefined,
      targetDomain: url.searchParams.get("targetDomain") || undefined,
      targetEntityType: url.searchParams.get("targetEntityType") || undefined,
      targetEntityId: url.searchParams.get("targetEntityId") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });
    if (!parsed.success) {
      throw new AuthError(400, "Filtros de sugestões de IA inválidos.");
    }
    return json(await listAiSuggestions(identity, parsed.data));
  }, request);
}

export const POST = limitRoute(
  "POST /api/ai/suggestions",
  function POST(request: Request) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const input = await readInput(request, createAiSuggestionInput);
      const result = await createAiSuggestion(identity, input, correlationId);
      if (!result.ok) {
        return json(
          {
            ok: false,
            code: result.code,
            error: result.error,
            suggestion: result.suggestion,
          },
          result.status,
        );
      }
      return json({ ok: true, suggestion: result.suggestion }, result.status);
    }, request);
  },
);
