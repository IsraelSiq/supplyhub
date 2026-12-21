import { json, respond } from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import { getLgpdRequest } from "@/modules/lgpd";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return respond(async (correlationId) => {
    const viewer = await requireViewer({ request, correlationId });
    const { id } = await context.params;
    const item = await getLgpdRequest(viewer, id);
    return json({ request: item });
  }, request);
}
