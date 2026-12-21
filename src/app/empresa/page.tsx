import { redirect } from "next/navigation";
import { getCompany } from "@/modules/auth-orgs/company";
import { CompanyForm } from "@/modules/auth-orgs/company-form";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireSession } from "@/modules/auth-orgs/http";

export default async function CompanyPage() {
  try {
    const profile = await getCompany(await requireSession());
    return <CompanyForm profile={profile} />;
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
