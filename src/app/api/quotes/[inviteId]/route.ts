import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { quoteInput } from "@/modules/quotes/input";
import { readInvitation, submitQuote } from "@/modules/quotes/service";
import { requestId } from "@/modules/rfq/http";

type Context = { params: Promise<{ inviteId: string }> };

async function access({ params }: Context) {
  return {
    identity: await requireSession(),
    inviteId: requestId((await params).inviteId),
  };
}
export function GET(_: Request, context: Context) {
  return respond(async () => json(await readInvitation(await access(context))));
}
export function POST(request: Request, context: Context) {
  return respond(async () => {
    assertSameOrigin(request);
    return json(
      await submitQuote(
        await access(context),
        await readInput(request, quoteInput),
      ),
      201,
    );
  });
}
