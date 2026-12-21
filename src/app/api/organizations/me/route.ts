import { getCompany, updateCompany } from "@/modules/auth-orgs/company";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { companyInput } from "@/modules/auth-orgs/validation";

export function GET() {
  return respond(async (correlationId) =>
    json(await getCompany(await requireSession({ correlationId }))),
  );
}

export function PUT(request: Request) {
  return respond(async (correlationId) => {
    assertSameOrigin(request);
    const identity = await requireSession({ request, correlationId });
    await updateCompany(identity, await readInput(request, companyInput));
    return json({ ok: true });
  }, request);
}
