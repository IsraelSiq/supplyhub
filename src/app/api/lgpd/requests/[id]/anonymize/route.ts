import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  anonymizeConfirmSchema,
  executeLgpdAnonymization,
} from "@/modules/lgpd";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireViewer({ request, correlationId });
    await readInput(request, anonymizeConfirmSchema);
    const { id } = await context.params;
    const updated = await executeLgpdAnonymization(viewer, id, {
      correlationId,
      ip: getClientIp(request),
    });
    return json({ request: updated });
  }, request);
}
