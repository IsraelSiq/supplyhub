import { redirect } from "next/navigation";
import { AuthError } from "@/modules/auth-orgs/errors";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import { requireViewer } from "@/modules/auth-orgs/viewer";
import {
  getLgpdRetentionPolicy,
  LGPD_DATA_INVENTORY,
  listLgpdRequests,
} from "@/modules/lgpd";
import { PrivacyPanel } from "@/modules/lgpd/privacy-panel";

export default async function CompanyPrivacyPage() {
  try {
    const viewer = await requireViewer();
    const requests = await listLgpdRequests(viewer);
    return (
      <PrivacyPanel
        initialRequests={requests}
        policy={getLgpdRetentionPolicy()}
        inventory={LGPD_DATA_INVENTORY}
        canManageOrganization={hasPermission(viewer.role, "company:write")}
        organizationName={viewer.organizationName}
        currentUserId={viewer.userId}
      />
    );
  } catch (error) {
    if (error instanceof AuthError && error.status === 401) redirect("/login");
    if (error instanceof AuthError && error.status === 403) {
      return (
        <p role="alert" className="mx-auto max-w-3xl px-4 py-12">
          {error.message}
        </p>
      );
    }
    return (
      <p role="alert" className="mx-auto max-w-3xl px-4 py-12">
        Não foi possível carregar o painel de privacidade e LGPD.
      </p>
    );
  }
}
