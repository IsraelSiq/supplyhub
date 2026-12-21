import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  createRequisition,
  createRequisitionInput,
  listRequisitions,
  listRequisitionsFilter,
} from "@/modules/requisitions";

export function GET(request: Request) {
  return respond(async (correlationId) => {
    const identity = await requireSession({ request, correlationId });
    const url = new URL(request.url);
    const parsed = listRequisitionsFilter.safeParse({
      status: url.searchParams.get("status") || undefined,
    });
    if (!parsed.success) {
      throw new AuthError(400, "Filtro de status inválido.");
    }
    return json(await listRequisitions(identity, parsed.data));
  }, request);
}

export const POST = limitRoute(
  "POST /api/requisitions",
  function POST(request: Request) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      return json(
        await createRequisition(
          await requireSession({ request, correlationId }),
          await readInput(request, createRequisitionInput),
          correlationId,
        ),
        201,
      );
    }, request);
  },
);
