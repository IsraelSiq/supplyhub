import { login } from "@/modules/auth-orgs/auth";
import {
  assertSameOrigin,
  authResponse,
  getClientIp,
  readInput,
  respond,
  sessionFromCookie,
} from "@/modules/auth-orgs/http";
import { loginInput } from "@/modules/auth-orgs/validation";

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const input = await readInput(request, loginInput);
    return authResponse(
      await login(
        input,
        getClientIp(request),
        await sessionFromCookie(),
        correlationId,
      ),
    );
  }, request);
}
