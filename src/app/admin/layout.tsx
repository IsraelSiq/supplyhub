import { unstable_rethrow } from "next/navigation";
import { currentViewer } from "@/modules/auth-orgs/viewer";
import { AdminNav } from "./admin-nav";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const viewer = await currentViewer().catch((error) => {
    unstable_rethrow(error);
    return null;
  });
  return (
    <>
      {viewer?.isPlatformAdmin && <AdminNav />}
      {children}
    </>
  );
}
