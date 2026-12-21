import { getDb } from "@/db";
import { requireCatalogViewer } from "@/modules/catalog/access";
import { respondCatalog } from "@/modules/catalog/http";
import { serveProductMediaFile } from "@/modules/catalog/media";
import { limitRoute } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

export const GET = limitRoute(
  "GET /api/products/[id]/media/[mediaId]/file",
  async (
    request: Request,
    context: { params: Promise<{ id: string; mediaId: string }> },
  ) =>
    respondCatalog(async (correlationId) => {
      const viewer = await requireCatalogViewer({ request, correlationId });
      const { id, mediaId } = await context.params;
      const download =
        new URL(request.url).searchParams.get("download") === "1";
      return serveProductMediaFile(getDb(), viewer, id, mediaId, { download });
    }, request),
);
