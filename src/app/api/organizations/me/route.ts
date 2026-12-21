import { getCompany, updateCompany } from "@/modules/auth-orgs/company";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { companyInput } from "@/modules/auth-orgs/validation";
import { limitRoute } from "@/modules/platform/rate-limit";

export const GET = limitRoute(
  "GET /api/organizations/me",
  function GET(request: Request) {
    return respond(
      async (correlationId) =>
        json(
          await getCompany(await requireSession({ request, correlationId })),
        ),
      request,
    );
  },
);

export const PUT = limitRoute(
  "PUT /api/organizations/me",
  function PUT(request: Request) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      await updateCompany(identity, await readInput(request, companyInput));
      return json({ ok: true });
    }, request);
  },
);
