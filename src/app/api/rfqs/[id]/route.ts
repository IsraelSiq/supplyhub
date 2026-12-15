import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { readComparison } from "@/modules/orders/service";
import { requestId } from "@/modules/rfq/http";

export function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return respond(async () =>
    json(
      await readComparison(
        await requireSession(),
        requestId((await params).id),
      ),
    ),
  );
}
