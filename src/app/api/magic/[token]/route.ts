import {
  assertSameOrigin,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { quoteInput } from "@/modules/quotes/input";
import { readInvitation, submitQuote } from "@/modules/quotes/service";
import { magicIp } from "@/modules/rfq/http";

type Context = { params: Promise<{ token: string }> };

export function GET(request: Request, { params }: Context) {
  return respond(async () =>
    json(
      await readInvitation({
        token: (await params).token,
        ip: magicIp(request.headers),
      }),
    ),
  );
}
export function POST(request: Request, { params }: Context) {
  return respond(async () => {
    assertSameOrigin(request);
    return json(
      await submitQuote(
        { token: (await params).token, ip: magicIp(request.headers) },
        await readInput(request, quoteInput),
      ),
      201,
    );
  });
}
