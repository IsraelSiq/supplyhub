import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import {
  updateLgpdRequestSchema,
  updateLgpdRequestStatus,
} from "@/modules/lgpd";
import { limitRoute } from "@/modules/platform/rate-limit";

export const PATCH = limitRoute(
  "PATCH /api/admin/lgpd/requests/[id]",
  async function PATCH(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const admin = await requirePlatformAdmin({ request, correlationId });
      const input = await readInput(request, updateLgpdRequestSchema);
      const { id } = await context.params;
      const updated = await updateLgpdRequestStatus(admin, id, input, {
        correlationId,
        ip: getClientIp(request),
      });
      return json({ request: updated });
    }, request);
  },
);
