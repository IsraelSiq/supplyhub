import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";
import { requestId, sideInput } from "@/modules/rfq/http";
import { StorageError } from "@/modules/storage";

export async function fiscalScope(
  request: Request,
  id: string,
  correlationId: string,
) {
  const identity = await requireSession({ request, correlationId });
  const side = sideInput.safeParse(
    new URL(request.url).searchParams.get("side") ?? undefined,
  );
  if (!side.success) throw new AuthError(400, "Perfil de pedidos inválido.");
  return { identity, side: side.data, orderId: requestId(id) };
}

export async function withFiscalStorage<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof StorageError) {
      throw new AuthError(error.status, error.message);
    }
    throw error;
  }
}
