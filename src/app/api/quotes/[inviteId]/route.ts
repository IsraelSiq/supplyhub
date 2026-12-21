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

async function access(
  { params }: Context,
  request: Request,
  correlationId: string,
) {
  return {
    identity: await requireSession({ request, correlationId }),
    inviteId: requestId((await params).inviteId),
  };
}
export function GET(request: Request, context: Context) {
  return respond(
    async (correlationId) =>
      json(await readInvitation(await access(context, request, correlationId))),
    request,
  );
}
export function POST(request: Request, context: Context) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    return json(
      await submitQuote(
        await access(context, request, correlationId),
        await readInput(request, quoteInput),
        correlationId,
      ),
      201,
    );
  }, request);
}
