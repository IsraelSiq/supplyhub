import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { basketInput } from "@/modules/rfq/input";
import { previewSuppliers } from "@/modules/rfq/matching";
import { limitRoute } from "@/modules/platform/rate-limit";

export const POST = limitRoute(
  "POST /api/rfqs/match",
  function POST(request: Request) {
    return respond(async () => {
      assertSameOrigin(request);
      return json(
        await previewSuppliers(
          await requireSession(),
          await readInput(request, basketInput),
        ),
      );
    });
  },
);
