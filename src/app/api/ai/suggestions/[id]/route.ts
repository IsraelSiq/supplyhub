import { getAiSuggestion } from "@/modules/ai-governance";
import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { requestId } from "@/modules/rfq/http";

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    const identity = await requireSession({ request, correlationId });
    const { id } = await context.params;
    return json(await getAiSuggestion(identity, requestId(id)));
  }, request);
}
