import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { sendInput } from "@/modules/rfq/input";
import { listRfqs, sendRfq } from "@/modules/rfq/service";

export function GET() {
  return respond(async () =>
    json({ rfqs: await listRfqs(await requireSession()) }),
  );
}
export function POST(request: Request) {
  return respond(async () => {
    assertSameOrigin(request);
    return json(
      await sendRfq(
        await requireSession(),
        await readInput(request, sendInput),
      ),
      201,
    );
  });
}
