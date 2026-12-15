import { AuthError } from "@/modules/auth-orgs/errors";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { readOrders, updateOrderStatus } from "@/modules/orders/service";
import { requestId, sideInput, statusInput } from "@/modules/rfq/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return respond(async () => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    const [order] = await readOrders(
      await requireSession(),
      side.data,
      requestId((await params).id),
    );
    return json(order);
  });
}
export function PATCH(request: Request, { params }: Context) {
  return respond(async () => {
    assertSameOrigin(request);
    const identity = await requireSession();
    const { status } = await readInput(request, statusInput);
    return json(
      await updateOrderStatus(identity, requestId((await params).id), status),
    );
  });
}
