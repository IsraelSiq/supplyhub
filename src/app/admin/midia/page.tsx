import { getDb } from "@/db";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { listProductMediaForAdmin } from "@/modules/catalog/media";
import { MediaModerationClient } from "./media-moderation-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Moderação de mídia · SupplyHub" };

export default async function AdminMediaModerationPage() {
  await requirePlatformAdmin();
  const items = await listProductMediaForAdmin(getDb());
  return (
    <MediaModerationClient
      initialItems={items.map((item) => ({
        ...item,
        reviewedAt: item.reviewedAt ? item.reviewedAt.toISOString() : null,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }))}
    />
  );
}
