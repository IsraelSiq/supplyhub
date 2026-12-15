import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { AuthError } from "@/modules/auth-orgs/errors";
import { readOrders } from "@/modules/orders/service";
import { sideInput } from "@/modules/rfq/http";

export function GET(request: Request) {
  return respond(async () => {
    const side = sideInput.safeParse(
      new URL(request.url).searchParams.get("side") ?? undefined,
    );
    if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
    return json({
      orders: await readOrders(await requireSession(), side.data),
    });
  });
}
