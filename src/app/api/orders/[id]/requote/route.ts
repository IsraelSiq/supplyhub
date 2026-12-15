import {
  assertSameOrigin,
  json,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { requote } from "@/modules/orders/service";
import { requestId } from "@/modules/rfq/http";

export function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return respond(async () => {
    assertSameOrigin(request);
    return json(
      await requote(await requireSession(), requestId((await params).id)),
      201,
    );
  });
}
