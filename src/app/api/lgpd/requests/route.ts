import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  createLgpdRequest,
  createLgpdRequestSchema,
  listLgpdRequests,
} from "@/modules/lgpd";

export async function GET(request: Request) {
  return respond(async (correlationId) => {
    const viewer = await requireViewer({ request, correlationId });
    const requests = await listLgpdRequests(viewer);
    return json({ requests });
  }, request);
}

export async function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const viewer = await requireViewer({ request, correlationId });
    const input = await readInput(request, createLgpdRequestSchema);
    const created = await createLgpdRequest(viewer, input, {
      correlationId,
      ip: getClientIp(request),
    });
    return json({ request: created }, 201);
  }, request);
}
