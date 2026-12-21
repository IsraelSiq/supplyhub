import { redirect, unstable_rethrow } from "next/navigation";
import { AuthError } from "@/modules/auth-orgs/errors";
import { requireViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { getMySupplierPublicProfile } from "@/modules/suppliers/public-profile";
import {
  SupplierProfileForm,
  type SupplierProfileFormState,
} from "./supplier-profile-form";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Vitrine pública do fornecedor · SupplyHub",
  robots: { index: false, follow: false },
};

function slugify(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 120);
}

function formState(
  profile: Awaited<ReturnType<typeof getMySupplierPublicProfile>>["profile"],
  fallbackSlug: string,
): SupplierProfileFormState {
  return {
    slug: profile?.slug ?? fallbackSlug,
    displayName: profile?.displayName ?? "",
    headline: profile?.headline ?? "",
    description: profile?.description ?? "",
    website: profile?.website ?? "",
    contactEmail: profile?.contactEmail ?? "",
    contactPhone: profile?.contactPhone ?? "",
    contactWhatsapp: profile?.contactWhatsapp ?? "",
    showContactEmail: profile?.showContactEmail ?? false,
    showContactPhone: profile?.showContactPhone ?? false,
    showContactWhatsapp: profile?.showContactWhatsapp ?? false,
    showCoverage: profile?.showCoverage ?? true,
    showOffers: profile?.showOffers ?? true,
    published: profile?.published ?? false,
    indexingAllowed: profile?.indexingAllowed ?? false,
  };
}

export default async function SupplierShowcaseSettingsPage() {
  let viewer: Viewer | null = null;
  try {
    viewer = await requireViewer();
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AuthError && error.status === 401) redirect("/login");
    if (error instanceof AuthError && error.status === 403) {
      return (
        <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
          <h1 className="text-2xl font-semibold">Acesso bloqueado</h1>
          <p className="text-muted-foreground">{error.message}</p>
        </div>
      );
    }
    console.error("[fornecedores/vitrine]", error);
  }
  if (!viewer) redirect("/login");

  try {
    const data = await getMySupplierPublicProfile(viewer);
    const fallbackName =
      data.organization.tradeName || data.organization.legalName;
    const initial = formState(
      data.profile,
      slugify(fallbackName) || "fornecedor",
    );
    if (!initial.displayName) initial.displayName = fallbackName;
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-10">
        <div className="max-w-3xl space-y-2">
          <h1 className="text-3xl font-bold tracking-tight">
            Vitrine pública do fornecedor
          </h1>
          <p className="text-sm text-muted-foreground">
            Configure somente os dados comerciais que sua empresa autoriza
            publicar. Endereço legal, documentos, CNPJ, RFQs e cotações não
            entram nesta página.
          </p>
        </div>
        <SupplierProfileForm
          initial={initial}
          organizationName={data.organization.legalName}
          fallbackName={fallbackName}
          coverage={data.coverage}
          offers={data.offers}
          reviewStatus={data.profile?.reviewStatus ?? null}
          reviewNote={data.profile?.reviewNote ?? null}
          canEdit={data.canEdit}
        />
      </div>
    );
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof AuthError && error.status === 403) {
      return (
        <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
          <h1 className="text-2xl font-semibold">Acesso restrito</h1>
          <p className="text-muted-foreground">{error.message}</p>
        </div>
      );
    }
    console.error("[fornecedores/vitrine]", error);
    return (
      <div role="alert" className="mx-auto max-w-xl space-y-4 px-4 py-16">
        <h1 className="text-2xl font-semibold">Vitrine indisponível</h1>
        <p className="text-muted-foreground">
          Não foi possível carregar a vitrine. Tente novamente em instantes.
        </p>
      </div>
    );
  }
}
