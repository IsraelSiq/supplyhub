"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { SupplierShowcaseView } from "@/components/supplier-showcase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sendForm } from "@/modules/auth-orgs/form-controls";
import type {
  SupplierCoverageSummary,
  SupplierShowcaseOffer,
} from "@/modules/suppliers/public-profile";

export type SupplierProfileFormState = {
  slug: string;
  displayName: string;
  headline: string;
  description: string;
  website: string;
  contactEmail: string;
  contactPhone: string;
  contactWhatsapp: string;
  showContactEmail: boolean;
  showContactPhone: boolean;
  showContactWhatsapp: boolean;
  showCoverage: boolean;
  showOffers: boolean;
  published: boolean;
  indexingAllowed: boolean;
};

function TextField({
  label,
  value,
  onChange,
  ...props
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"input">, "value" | "onChange">) {
  return (
    <label className="block space-y-1 text-sm font-medium">
      <span>{label}</span>
      <Input
        {...props}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function CheckboxField({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex gap-3 rounded-lg border p-3 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1"
      />
      <span>
        <span className="block font-medium">{label}</span>
        {description && (
          <span className="block text-xs text-muted-foreground">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

export function SupplierProfileForm({
  initial,
  organizationName,
  fallbackName,
  coverage,
  offers,
  reviewStatus,
  reviewNote,
  canEdit,
}: {
  initial: SupplierProfileFormState;
  organizationName: string;
  fallbackName: string;
  coverage: SupplierCoverageSummary[];
  offers: SupplierShowcaseOffer[];
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED" | null;
  reviewNote: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const update = <K extends keyof SupplierProfileFormState>(
    key: K,
    value: SupplierProfileFormState[K],
  ) => setState((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setNotice("");
    setError("");
    try {
      await sendForm("/api/supplier-profile/me", "PUT", state);
      setNotice(
        "Vitrine salva e enviada para moderação. A pré-visualização foi atualizada.",
      );
      router.refresh();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Não foi possível salvar.",
      );
    } finally {
      setPending(false);
    }
  }

  const preview = {
    organizationId: "preview",
    slug: state.slug,
    name: state.displayName || fallbackName,
    headline: state.headline || null,
    description: state.description || null,
    website: state.website || null,
    contactEmail: state.showContactEmail ? state.contactEmail || null : null,
    contactPhone: state.showContactPhone ? state.contactPhone || null : null,
    contactWhatsapp: state.showContactWhatsapp
      ? state.contactWhatsapp || null
      : null,
    coverage: state.showCoverage
      ? coverage.map((area) => {
          if (area.type === "BRASIL") return "Atende todo o Brasil";
          if (area.type === "STATE" && area.state)
            return `Estado de ${area.state}`;
          if (area.type === "CITY" && area.city && area.state)
            return `${area.city}/${area.state}`;
          return "Faixas de CEP sob consulta";
        })
      : [],
    categories: state.showOffers
      ? [...new Set(offers.map((offer) => offer.categoryName))].sort((a, b) =>
          a.localeCompare(b, "pt-BR"),
        )
      : [],
    offers: state.showOffers ? offers : [],
    published: state.published,
    indexingAllowed: state.indexingAllowed,
    reviewStatus: reviewStatus ?? "PENDING",
    reviewNote,
  };

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,28rem)_1fr]">
      <form method="post" onSubmit={submit} className="space-y-6">
        <fieldset disabled={pending || !canEdit} className="space-y-6">
          <section className="space-y-4" aria-labelledby="profile-basics">
            <div>
              <h2 id="profile-basics" className="text-lg font-semibold">
                Conteúdo público
              </h2>
              <p className="text-sm text-muted-foreground">
                Estes campos são opt-in e substituem dados internos da empresa.
              </p>
            </div>
            <TextField
              label="Endereço público"
              value={state.slug}
              onChange={(value) => update("slug", value)}
              minLength={3}
              maxLength={120}
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              required
            />
            <TextField
              label="Nome de exibição"
              value={state.displayName}
              onChange={(value) => update("displayName", value)}
              maxLength={200}
              placeholder={organizationName}
              required
            />
            <TextField
              label="Título comercial"
              value={state.headline}
              onChange={(value) => update("headline", value)}
              maxLength={160}
            />
            <label className="block space-y-1 text-sm font-medium">
              <span>Descrição pública</span>
              <textarea
                value={state.description}
                onChange={(event) => update("description", event.target.value)}
                maxLength={2000}
                rows={6}
                className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <TextField
              label="Site público"
              type="url"
              value={state.website}
              onChange={(value) => update("website", value)}
              maxLength={300}
              placeholder="https://"
            />
          </section>

          <section className="space-y-4" aria-labelledby="profile-contact">
            <div>
              <h2 id="profile-contact" className="text-lg font-semibold">
                Canais autorizados
              </h2>
              <p className="text-sm text-muted-foreground">
                Um canal só aparece quando o dado e a autorização estão
                preenchidos.
              </p>
            </div>
            <TextField
              label="E-mail público"
              type="email"
              value={state.contactEmail}
              onChange={(value) => update("contactEmail", value)}
              maxLength={254}
            />
            <CheckboxField
              label="Publicar e-mail"
              checked={state.showContactEmail}
              onChange={(checked) => update("showContactEmail", checked)}
            />
            <TextField
              label="Telefone público"
              type="tel"
              value={state.contactPhone}
              onChange={(value) => update("contactPhone", value)}
              maxLength={20}
            />
            <CheckboxField
              label="Publicar telefone"
              checked={state.showContactPhone}
              onChange={(checked) => update("showContactPhone", checked)}
            />
            <TextField
              label="WhatsApp público"
              type="tel"
              value={state.contactWhatsapp}
              onChange={(value) => update("contactWhatsapp", value)}
              maxLength={20}
            />
            <CheckboxField
              label="Publicar WhatsApp"
              checked={state.showContactWhatsapp}
              onChange={(checked) => update("showContactWhatsapp", checked)}
            />
          </section>

          <section className="space-y-4" aria-labelledby="profile-visibility">
            <h2 id="profile-visibility" className="text-lg font-semibold">
              Visibilidade
            </h2>
            <CheckboxField
              label="Mostrar cobertura"
              description="Faixas de CEP são generalizadas e nunca expõem endereços."
              checked={state.showCoverage}
              onChange={(checked) => update("showCoverage", checked)}
            />
            <CheckboxField
              label="Mostrar ofertas ativas"
              checked={state.showOffers}
              onChange={(checked) => update("showOffers", checked)}
            />
            <CheckboxField
              label="Publicar vitrine após aprovação"
              description="Toda alteração volta para análise da moderação antes de ficar pública."
              checked={state.published}
              onChange={(checked) => update("published", checked)}
            />
            <CheckboxField
              label="Permitir indexação por buscadores"
              description="Desmarcado, a página recebe noindex e nofollow."
              checked={state.indexingAllowed}
              onChange={(checked) => update("indexingAllowed", checked)}
            />
          </section>

          {reviewStatus && (
            <div className="rounded-xl border p-4 text-sm" role="status">
              <p className="font-medium">
                Status de moderação:{" "}
                {reviewStatus === "APPROVED"
                  ? "aprovada"
                  : reviewStatus === "REJECTED"
                    ? "recusada"
                    : "em análise"}
              </p>
              {reviewNote && (
                <p className="pt-1 text-muted-foreground">{reviewNote}</p>
              )}
            </div>
          )}

          {notice && (
            <p
              role="status"
              className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"
            >
              {notice}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          {canEdit ? (
            <Button type="submit" disabled={pending}>
              {pending ? "Salvando…" : "Salvar vitrine"}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              Você pode consultar, mas não editar esta vitrine.
            </p>
          )}
        </fieldset>
      </form>

      <div className="min-w-0">
        <SupplierShowcaseView supplier={preview} preview />
      </div>
    </div>
  );
}
