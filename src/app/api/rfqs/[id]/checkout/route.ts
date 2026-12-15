import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { checkout } from "@/modules/orders/service";
import { awardInput, requestId } from "@/modules/rfq/http";

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return respond(async () => {
    assertSameOrigin(request);
    const identity = await requireSession();
    const { mode, expected } = await readInput(request, awardInput);
    return json(
      {
        orders: await checkout(
          identity,
          requestId((await params).id),
          mode,
          expected,
        ),
      },
      201,
    );
  });
}
