import { getDb } from "@/db";
import { moderateOrganization, moderationInput } from "@/modules/admin";
import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { limitRoute } from "@/modules/platform/rate-limit";

export const PATCH = limitRoute(
  "PATCH /api/admin/organizations/[id]",
  function PATCH(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const actor = await requirePlatformAdmin();
      const { id } = await context.params;
      const input = await readInput(request, moderationInput);
      const organization = await moderateOrganization(
        getDb(),
        actor,
        id,
        input,
        getClientIp(request),
        correlationId,
      );
      return json({ organization });
    }, request);
  },
);
