import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { listSupplierInvites } from "@/modules/rfq/service";

export function GET() {
  return respond(async () =>
    json({ invites: await listSupplierInvites(await requireSession()) }),
  );
}
