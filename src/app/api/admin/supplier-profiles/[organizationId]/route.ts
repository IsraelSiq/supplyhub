import { getDb } from "@/db";
import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { limitRoute } from "@/modules/platform/rate-limit";
import {
  moderateSupplierPublicProfile,
  supplierPublicProfileModerationInput,
} from "@/modules/suppliers/public-profile";

export const PATCH = limitRoute(
  "PATCH /api/admin/supplier-profiles/[organizationId]",
  function PATCH(
    request: Request,
    context: { params: Promise<{ organizationId: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const actor = await requirePlatformAdmin();
      const { organizationId } = await context.params;
      const input = await readInput(
        request,
        supplierPublicProfileModerationInput,
      );
      const profile = await moderateSupplierPublicProfile(
        getDb(),
        actor,
        organizationId,
        input,
        getClientIp(request),
        correlationId,
      );
      return json({ profile });
    }, request);
  },
);
