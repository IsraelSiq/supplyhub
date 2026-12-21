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

const magicQuoteInput = z.object({
  token: z.string().max(256),
  quote: quoteInput,
});

export function POST(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const { token, quote } = await readInput(request, magicQuoteInput);
    return json(
      await submitQuote(
        { token, ip: magicIp(request.headers) },
        quote,
        correlationId,
      ),
      201,
    );
  }, request);
}
