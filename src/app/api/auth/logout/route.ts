import { getDb } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import {
  assertSameOrigin,
  authResponse,
  getClientIp,
  respond,
  sessionFromCookie,
} from "@/modules/auth-orgs/http";
import { getSessionStatus, revokeSession } from "@/modules/auth-orgs/session";

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const token = await sessionFromCookie();
    const state = await getSessionStatus(token);
    await revokeSession(token);
    if (state.status === "active" || state.status === "suspended") {
      await recordAuditEvent(getDb(), {
        organizationId: state.identity.organizationId,
        actorUserId: state.identity.userId,
        action: "auth.logout",
        entityType: "auth_session",
        entityId: state.identity.organizationId,
        outcome: "SUCCESS",
        source: "AUTH",
        correlationId,
        ip: getClientIp(request),
      });
    }
    return authResponse("");
  }, request);
}
