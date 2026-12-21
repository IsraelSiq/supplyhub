import { z } from "zod";
import {
  listAdminAiSuggestions,
  listAiSuggestionsFilter,
} from "@/modules/ai-governance";
import { AuthError } from "@/modules/auth-orgs/errors";
import { json, respond } from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";

const adminFilterSchema = listAiSuggestionsFilter.extend({
  organizationId: z.string().uuid().optional(),
});

export function GET(request: Request) {
  return respond(async (correlationId) => {
    await requirePlatformAdmin({ request, correlationId });
    const url = new URL(request.url);
    const parsed = adminFilterSchema.safeParse({
      organizationId: url.searchParams.get("organizationId") || undefined,
      reviewStatus: url.searchParams.get("reviewStatus") || undefined,
      targetDomain: url.searchParams.get("targetDomain") || undefined,
      targetEntityType: url.searchParams.get("targetEntityType") || undefined,
      targetEntityId: url.searchParams.get("targetEntityId") || undefined,
      limit: url.searchParams.get("limit") || undefined,
    });
    if (!parsed.success) {
      throw new AuthError(400, "Filtros de governança de IA inválidos.");
    }
    return json(await listAdminAiSuggestions(parsed.data));
  }, request);
}
