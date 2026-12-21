import Link from "next/link";
import { redirect } from "next/navigation";
import { getCompany } from "@/modules/auth-orgs/company";
import { CompanyForm } from "@/modules/auth-orgs/company-form";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";

export default async function CompanyPage() {
  try {
    const profile = await getCompany(await requireSession());
    return (
      <>
        <CompanyForm profile={profile} />
        <div className="mx-auto max-w-3xl px-4 pb-10">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm">
            <div>
              <p className="font-medium">Privacidade e LGPD</p>
              <p className="text-muted-foreground text-xs">
                Exporte seus dados em storage privado ou solicite correção e
                anonimização.
              </p>
            </div>
            <Link
              href="/empresa/privacidade"
              className="hover:bg-muted rounded-lg border px-3 py-1.5 text-sm font-medium"
            >
              Gerenciar LGPD
            </Link>
          </div>
        </div>
      </>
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
        Não foi possível carregar o perfil da empresa.
      </p>
    );
  }
}
