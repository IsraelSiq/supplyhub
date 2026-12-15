import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";

export type AdminGuard = { viewer: Viewer } | { denied: ReactNode };

export async function adminGuard(): Promise<AdminGuard> {
  let viewer: Viewer | null;
  try {
    viewer = await currentViewer();
  } catch (error) {
    unstable_rethrow(error);
    console.error("[admin]", error);
    return {
      denied: (
        <AdminNotice
          title="Painel indisponível"
          message="Não foi possível verificar seu acesso. Tente novamente em instantes."
        />
      ),
    };
  }
  if (!viewer) redirect("/login");
  if (!viewer.isPlatformAdmin) {
    return {
      denied: (
        <AdminNotice
          title="Acesso restrito"
          message="Esta área é exclusiva da administração da plataforma SupplyHub."
        />
      ),
    };
  }
  return { viewer };
}

function AdminNotice({ title, message }: { title: string; message: string }) {
  return (
    <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-muted-foreground">{message}</p>
      <Link href="/" className={buttonVariants({ variant: "outline" })}>
        Voltar ao início
      </Link>
    </div>
  );
}
