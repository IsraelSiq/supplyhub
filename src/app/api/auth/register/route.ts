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
import { limitRoute } from "@/modules/platform/rate-limit";

export const POST = limitRoute(
  "POST /api/auth/register",
  function POST(request: Request) {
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
  },
);
