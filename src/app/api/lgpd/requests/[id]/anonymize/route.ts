import {
  assertSameOrigin,
  getClientIp,
  json,
  readInput,
  respond,
} from "@/modules/auth-orgs/http";
import {
  sessionCookie,
  sessionCookieOptions,
} from "@/modules/auth-orgs/session";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  anonymizeConfirmSchema,
  executeLgpdAnonymization,
} from "@/modules/lgpd";
import { limitRoute } from "@/modules/platform/rate-limit";

export const POST = limitRoute(
  "POST /api/lgpd/requests/[id]/anonymize",
  async function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      assertSameOrigin(request);
      const viewer = await requireViewer({ request, correlationId });
      await readInput(request, anonymizeConfirmSchema);
      const { id } = await context.params;
      const updated = await executeLgpdAnonymization(viewer, id, {
        correlationId,
        ip: getClientIp(request),
      });
      const sessionRevoked =
        updated.scope === "ORGANIZATION"
          ? updated.organizationId === viewer.organizationId
          : (updated.subjectUserId ?? updated.requesterUserId) ===
            viewer.userId;
      const response = json({ request: updated, sessionRevoked });
      if (sessionRevoked) {
        response.cookies.set(sessionCookie, "", {
          ...sessionCookieOptions,
          maxAge: 0,
        });
      }
      return response;
    }, request);
  },
);
