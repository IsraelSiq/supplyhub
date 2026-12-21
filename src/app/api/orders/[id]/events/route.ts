import { AuthError } from "@/modules/auth-orgs/errors";
import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { listOrderEvents } from "@/modules/orders/service";
import { requestId, sideInput } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return respond(async (correlationId) => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    const events = await listOrderEvents(
      await requireSession({ request, correlationId }),
      side.data,
      requestId((await params).id),
    );
    return json({ events });
  }, request);
}
