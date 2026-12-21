import { z } from "zod";
import {
  assertSameOrigin,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { quoteInput } from "@/modules/quotes/input";
import { submitQuote } from "@/modules/quotes/service";
import { magicIp } from "@/modules/rfq/http";
import { rateLimit } from "@/modules/platform/rate-limit";

const magicQuoteInput = z.object({
  token: z.string().max(256),
  quote: quoteInput,
});

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const input = await readInput(request, magicQuoteInput).catch(
      (error: unknown) => ({ error }),
    );
    return rateLimit(
      "POST /api/magic",
      request,
      () =>
        respond(
          async () => {
            if ("error" in input) throw input.error;
            return json(
              await submitQuote(
                { token: input.token, ip: magicIp(request.headers) },
                input.quote,
                correlationId,
              ),
              201,
            );
          },
          request,
          correlationId,
        ),
      "token" in input ? input.token : undefined,
    );
  }, request);
}
