import {
  assertSameOrigin,
  json,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { requote } from "@/modules/orders/service";
import { requestId } from "@/modules/rfq/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const POST = limitRoute(
  "POST /api/orders/[id]/requote",
  function POST(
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
  },
);
