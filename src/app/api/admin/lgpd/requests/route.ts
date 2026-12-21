import { json, respond } from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { listAllLgpdRequests } from "@/modules/lgpd";

export async function GET(request: Request) {
  return respond(async (correlationId) => {
    const admin = await requirePlatformAdmin({ request, correlationId });
    const requests = await listAllLgpdRequests(admin);
    return json({ requests });
  }, request);
}
