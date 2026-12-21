import { NextResponse } from "next/server";
import { getClientIp, respond } from "@/modules/auth-orgs/http";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import { downloadLgpdExport } from "@/modules/lgpd";
import { limitRoute } from "@/modules/platform/rate-limit";

export const GET = limitRoute(
  "GET /api/lgpd/requests/[id]/export",
  async function GET(
    request: Request,
    context: { params: Promise<{ id: string }> },
  ) {
    return respond(async (correlationId) => {
      const viewer = await requireViewer({ request, correlationId });
      const { id } = await context.params;
      const downloadResponse = await downloadLgpdExport(viewer, id, {
        correlationId,
        ip: getClientIp(request),
      });
      return new NextResponse(downloadResponse.body, {
        status: downloadResponse.status,
        headers: downloadResponse.headers,
      });
    }, request);
  },
);
