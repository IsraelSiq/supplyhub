import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/format";
import type { SupplierShowcase } from "@/modules/suppliers/public-profile";

function phoneHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function whatsappHref(phone: string) {
  const digits = phone.replace(/\D/g, "");
  const international =
    phone.trim().startsWith("+") || digits.length > 11 ? digits : `55${digits}`;
  return `https://wa.me/${international}`;
}

export function SupplierShowcaseView({
  supplier,
  preview = false,
}: {
  supplier: SupplierShowcase;
  preview?: boolean;
}) {
  const contacts: { label: string; value: string; href: string }[] = [];
  if (supplier.contactEmail) {
    contacts.push({
      label: "E-mail",
      value: supplier.contactEmail,
      href: `mailto:${supplier.contactEmail}`,
    });
  }
  if (supplier.contactPhone) {
    contacts.push({
      label: "Telefone",
      value: supplier.contactPhone,
      href: phoneHref(supplier.contactPhone),
    });
  }
  if (supplier.contactWhatsapp) {
    contacts.push({
      label: "WhatsApp",
      value: supplier.contactWhatsapp,
      href: whatsappHref(supplier.contactWhatsapp),
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:py-12">
      {preview && (
        <p
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          Pré-visualização da vitrine. Visitantes só veem esta página depois da
          publicação e aprovação pela moderação.
        </p>
      )}

      <header className="grid gap-6 rounded-2xl border bg-card p-6 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium text-primary">
              Vitrine comercial moderada pela SupplyHub
            </p>
            <h1 className="max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
              {supplier.name}
            </h1>
            {supplier.headline && (
              <p className="max-w-2xl text-lg text-muted-foreground">
                {supplier.headline}
              </p>
            )}
          </div>
          {supplier.categories.length > 0 && (
            <ul
              aria-label="Categorias atendidas"
              className="flex flex-wrap gap-2"
            >
              {supplier.categories.map((category) => (
                <li key={category}>
                  <Badge variant="secondary">{category}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        {supplier.website && (
          <a
            href={supplier.website}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex h-10 items-center justify-center rounded-lg border px-4 text-sm font-medium hover:bg-muted"
          >
            Visitar site
          </a>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          {supplier.description && (
            <section aria-labelledby="supplier-about" className="space-y-3">
              <h2 id="supplier-about" className="text-2xl font-semibold">
                Sobre o fornecedor
              </h2>
              <p className="max-w-3xl whitespace-pre-line leading-7 text-muted-foreground">
                {supplier.description}
              </p>
            </section>
          )}

          <section aria-labelledby="supplier-offers" className="space-y-4">
            <div className="space-y-1">
              <h2 id="supplier-offers" className="text-2xl font-semibold">
                Ofertas ativas
              </h2>
              <p className="text-sm text-muted-foreground">
                Somente itens ativos no catálogo público do fornecedor.
              </p>
            </div>
            {supplier.offers.length === 0 ? (
              <Card>
                <CardContent className="pt-4 text-sm text-muted-foreground">
                  Nenhuma oferta pública ativa no momento.
                </CardContent>
              </Card>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {supplier.offers.map((offer) => (
                  <li key={offer.id}>
                    <Card className="h-full">
                      <CardHeader>
                        <CardTitle>
                          <h3>{offer.productName}</h3>
                        </CardTitle>
                        <p className="text-sm text-muted-foreground">
                          {[offer.productBrand, offer.categoryName]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </CardHeader>
                      <CardContent className="space-y-2 text-sm">
                        <p>{offer.packLabel}</p>
                        <p className="text-muted-foreground">
                          Pedido mínimo: {offer.minOrderQuantity}
                        </p>
                        {offer.priceMode === "PUBLIC_PRICE" &&
                        offer.referencePriceCents !== null ? (
                          <p className="font-medium">
                            {formatCents(offer.referencePriceCents)} por
                            embalagem
                          </p>
                        ) : offer.tiers.length === 0 ? (
                          <p className="font-medium">Preço sob cotação</p>
                        ) : null}
                        {offer.tiers.length > 0 && (
                          <ul className="space-y-1 text-muted-foreground">
                            {offer.tiers.map((tier) => (
                              <li key={tier.minQuantity}>
                                {tier.minQuantity}
                                {tier.maxQuantity === null
                                  ? "+"
                                  : `–${tier.maxQuantity}`}{" "}
                                embalagens: {formatCents(tier.unitPriceCents)}{" "}
                                por embalagem
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section aria-labelledby="supplier-contact">
            <Card>
              <CardHeader>
                <CardTitle>
                  <h3 id="supplier-contact">Canais autorizados</h3>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {contacts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    O fornecedor não publicou canais de contato direto.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {contacts.map((contact) => (
                      <li key={contact.label}>
                        <a
                          href={contact.href}
                          target={
                            contact.label === "WhatsApp" ? "_blank" : undefined
                          }
                          rel={
                            contact.label === "WhatsApp"
                              ? "noreferrer noopener"
                              : undefined
                          }
                          className="block rounded-lg border p-3 text-sm hover:bg-muted"
                        >
                          <span className="block font-medium">
                            {contact.label}
                          </span>
                          <span className="break-all text-muted-foreground">
                            {contact.value}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>

          {supplier.coverage.length > 0 && (
            <section aria-labelledby="supplier-coverage">
              <Card>
                <CardHeader>
                  <CardTitle>
                    <h3 id="supplier-coverage">Cobertura</h3>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    {supplier.coverage.map((area) => (
                      <li key={area}>{area}</li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
