import {
  assertSameOrigin,
  authResponse,
  respond,
  sessionFromCookie,
} from "@/modules/auth-orgs/http";
import { revokeSession } from "@/modules/auth-orgs/session";

export function POST(request: Request) {
  return respond(async () => {
    assertSameOrigin(request);
    await revokeSession(await sessionFromCookie());
    return authResponse("");
  });
}
