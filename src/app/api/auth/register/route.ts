import { registerCompany } from "@/modules/auth-orgs/auth";
import {
  assertSameOrigin,
  authResponse,
  getClientIp,
  readInput,
  respond,
  sessionFromCookie,
} from "@/modules/auth-orgs/http";
import { registrationInput } from "@/modules/auth-orgs/validation";

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const input = await readInput(request, registrationInput);
    return authResponse(
      await registerCompany(input, await sessionFromCookie(), {
        correlationId,
        ip: getClientIp(request),
      }),
      201,
    );
  }, request);
}
