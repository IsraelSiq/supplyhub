import { unstable_rethrow } from "next/navigation";
import { currentViewer } from "@/modules/auth-orgs/viewer";
import { SiteHeaderView } from "./site-header-view";

async function headerViewer() {
  try {
    const viewer = await currentViewer();
    if (!viewer) return null;
    const {
      userName,
      email,
      organizationName,
      organizationStatus,
      isBuyer,
      isSupplier,
      isPlatformAdmin,
      role,
    } = viewer;
    return {
      userName,
      email,
      organizationName,
      organizationStatus,
      isBuyer,
      isSupplier,
      isPlatformAdmin,
      role,
    };
  } catch (error) {
    unstable_rethrow(error);
    console.error("[site-header]", error);
    return null;
  }
}

export async function SiteHeader() {
  return <SiteHeaderView viewer={await headerViewer()} />;
}
