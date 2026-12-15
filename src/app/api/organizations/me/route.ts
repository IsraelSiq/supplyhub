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
  return respond(async () => json(await getCompany(await requireSession())));
}

export function PUT(request: Request) {
  return respond(async () => {
    assertSameOrigin(request);
    const identity = await requireSession();
    await updateCompany(identity, await readInput(request, companyInput));
    return json({ ok: true });
  });
}
