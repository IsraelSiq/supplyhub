import {
  getMySupplierPublicProfile,
  supplierPublicProfileInput,
  upsertMySupplierPublicProfile,
} from "@/modules/suppliers/public-profile";
import {
  assertSameOrigin,
  json,
  readInput,
  requireSession,
  respond,
} from "@/modules/auth-orgs/http";
import { limitRoute } from "@/modules/platform/rate-limit";

export const GET = limitRoute(
  "GET /api/supplier-profile/me",
  function GET(request: Request) {
    return respond(
      async (correlationId) =>
        json(
          await getMySupplierPublicProfile(
            await requireSession({ request, correlationId }),
          ),
        ),
      request,
    );
  },
);

export const PUT = limitRoute(
  "PUT /api/supplier-profile/me",
  function PUT(request: Request) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const identity = await requireSession({ request, correlationId });
      const input = await readInput(request, supplierPublicProfileInput);
      const profile = await upsertMySupplierPublicProfile(identity, input);
      return json({ profile });
    }, request);
  },
);
