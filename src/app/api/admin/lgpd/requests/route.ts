import { lgpdRequestStatus } from "@/db/schema";
import { AuthError } from "@/modules/auth-orgs/errors";
import { json, respond } from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { listAllLgpdRequests, type LgpdRequestStatus } from "@/modules/lgpd";

export async function GET(request: Request) {
  return respond(async (correlationId) => {
    const admin = await requirePlatformAdmin({ request, correlationId });
    const rawStatus = new URL(request.url).searchParams.get("status");
    let status: LgpdRequestStatus | undefined;
    if (rawStatus) {
      if (
        !(lgpdRequestStatus.enumValues as readonly string[]).includes(rawStatus)
      ) {
        throw new AuthError(400, "Filtro de status LGPD inválido.");
      }
      status = rawStatus as LgpdRequestStatus;
    }
    const requests = await listAllLgpdRequests(admin, { status });
    return json({ requests });
  }, request);
}
