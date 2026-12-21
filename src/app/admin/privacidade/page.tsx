import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { listAllLgpdRequests } from "@/modules/lgpd";
import { AdminPrivacyPanel } from "@/modules/lgpd/admin-privacy-panel";

export default async function AdminPrivacyPage() {
  const admin = await requirePlatformAdmin();
  const requests = await listAllLgpdRequests(admin);
  return <AdminPrivacyPanel initialRequests={requests} />;
}
