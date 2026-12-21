import { getDb } from "@/db";
import {
  assertSameOrigin,
  getClientIp,
  json,
  respond,
} from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { requestId } from "@/modules/rfq/http";
import { requeueDeadLetterJob } from "@/modules/worker";

export function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin({ request, correlationId });
    const id = requestId((await context.params).id);
    const job = await requeueDeadLetterJob(getDb(), id, {
      actorUserId: actor.userId,
      organizationId: actor.organizationId,
      correlationId,
      ip: getClientIp(request),
    });
    return json({ job });
  }, request);
}
