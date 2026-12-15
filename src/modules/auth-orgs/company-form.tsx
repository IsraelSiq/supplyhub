"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { CompanyProfile } from "./company";
import {
  AddressFields,
  CompanyKind,
  Field,
  SelectField,
  StateField,
  addressValues,
  inputValue,
  sendForm,
} from "./form-controls";
import type { CompanyInput } from "./validation";

type CoverageType = CompanyInput["coverage"][number]["type"];
type CoverageFields = CompanyProfile["coverage"][number];

const emptyCoverage: CoverageFields = {
  type: "BRASIL",
  state: null,
  city: null,
  cepStart: null,
  cepEnd: null,
};

function coverageValues(form: FormData, prefix: string, type: CoverageType) {
  switch (type) {
    case "STATE":
      return { type, state: inputValue(form, `${prefix}state`) };
    case "CITY":
      return {
        type,
        state: inputValue(form, `${prefix}state`),
        city: inputValue(form, `${prefix}city`),
      };
    case "CEP_RANGE":
      return {
        type,
        cepStart: inputValue(form, `${prefix}cepStart`),
        cepEnd: inputValue(form, `${prefix}cepEnd`),
      };
    default:
      return { type };
  }
}

export function CompanyForm({ profile }: { profile: CompanyProfile }) {
  const { company, canEdit } = profile;
  const router = useRouter();
  const [kind, setKind] = useState(
    company.isSupplier ? (company.isBuyer ? "HYBRID" : "SUPPLIER") : "BUYER",
  );
  const [addresses, setAddresses] = useState(
    profile.addresses.map((address, key) => ({ key, address })),
  );
  const [addressesDirty, setAddressesDirty] = useState(false);
  const [coverage, setCoverage] = useState(
    profile.coverage.map((area, key) => ({ key, area })),
  );
  const nextKey = useRef(profile.addresses.length + profile.coverage.length);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const nullable = (field: string) => inputValue(form, field).trim() || null;
    setPending(true);
    setNotice("");
    setError("");
    try {
      await sendForm("/api/organizations/me", "PUT", {
        kind,
        cnpj: inputValue(form, "cnpj"),
        legalName: inputValue(form, "legalName"),
        tradeName: nullable("tradeName"),
        email: nullable("email"),
        phone: nullable("phone"),
        whatsapp: nullable("whatsapp"),
        ...addressValues(form),
        ...(addressesDirty && {
          addresses: addresses.map(({ key }) => ({
            label: inputValue(form, `address-${key}-label`),
            ...addressValues(form, `address-${key}-`),
          })),
        }),
        coverage:
          kind === "BUYER"
            ? []
            : coverage.map(({ key, area }) =>
                coverageValues(form, `area-${key}-`, area.type),
              ),
      });
      if (kind === "BUYER") setCoverage([]);
      setAddressesDirty(false);
      setNotice("Dados da empresa salvos.");
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Não foi possível salvar.",
      );
    } finally {
      setPending(false);
    }
  }

  async function logout() {
    setPending(true);
    setNotice("");
    setError("");
    try {
      await sendForm("/api/auth/logout", "POST");
      router.replace("/login");
      router.refresh();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Não foi possível sair.",
      );
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Minha empresa</h1>
          {!canEdit && (
            <p className="text-sm text-muted-foreground">
              Você pode consultar, mas não editar este perfil.
            </p>
          )}
        </div>
        <Button
          variant="outline"
          type="button"
          disabled={pending}
          onClick={logout}
        >
          Sair
        </Button>
      </div>
      <form method="post" onSubmit={submit}>
        <fieldset disabled={pending || !canEdit} className="space-y-8">
          <section className="space-y-4" aria-labelledby="company-details">
            <h2 id="company-details" className="text-lg font-semibold">
              Dados da empresa
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Razão social"
                name="legalName"
                defaultValue={company.legalName}
                maxLength={200}
                required
              />
              <Field
                label="Nome fantasia"
                name="tradeName"
                defaultValue={company.tradeName ?? ""}
                maxLength={200}
              />
              <Field
                label="CNPJ"
                name="cnpj"
                defaultValue={company.cnpj}
                maxLength={18}
                required
              />
              <CompanyKind
                name="kind"
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              />
              <Field
                label="E-mail comercial"
                name="email"
                type="email"
                defaultValue={company.email ?? ""}
                maxLength={254}
              />
              <Field
                label="Telefone"
                name="phone"
                type="tel"
                defaultValue={company.phone ?? ""}
                maxLength={20}
              />
              <Field
                label="WhatsApp"
                name="whatsapp"
                type="tel"
                defaultValue={company.whatsapp ?? ""}
                maxLength={20}
              />
            </div>
          </section>

          <section className="space-y-4" aria-labelledby="company-addresses">
            <h2 id="company-addresses" className="text-lg font-semibold">
              Endereços
            </h2>
            <h3 className="text-sm font-semibold">Endereço principal</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <AddressFields address={company} />
            </div>
            {addresses.map(({ key, address }, index) => (
              <fieldset
                key={key}
                className="space-y-3 rounded-md border p-4"
                onChange={() => setAddressesDirty(true)}
              >
                <legend className="px-1 text-sm font-semibold">
                  Endereço adicional {index + 1}
                </legend>
                <Field
                  label="Identificação do endereço"
                  name={`address-${key}-label`}
                  defaultValue={address.label}
                  maxLength={80}
                  required
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <AddressFields prefix={`address-${key}-`} address={address} />
                </div>
                {canEdit && (
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => {
                      setAddresses(
                        addresses.filter((item) => item.key !== key),
                      );
                      setAddressesDirty(true);
                    }}
                  >
                    Remover endereço
                  </Button>
                )}
              </fieldset>
            ))}
            {canEdit && (
              <Button
                disabled={addresses.length >= 25}
                variant="outline"
                type="button"
                onClick={() => {
                  setAddresses([
                    ...addresses,
                    {
                      key: nextKey.current++,
                      address: {
                        label: "",
                        cep: "",
                        state: "",
                        city: "",
                        addressLine: "",
                      },
                    },
                  ]);
                  setAddressesDirty(true);
                }}
              >
                Adicionar endereço
              </Button>
            )}
          </section>

          {kind !== "BUYER" && (
            <section className="space-y-4" aria-labelledby="company-coverage">
              <h2 id="company-coverage" className="text-lg font-semibold">
                Áreas de cobertura
              </h2>
              {coverage.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Nenhuma área cadastrada.
                </p>
              )}
              {coverage.map(({ key, area }, index) => (
                <fieldset key={key} className="space-y-3 rounded-md border p-4">
                  <legend className="px-1 text-sm font-semibold">
                    Área {index + 1}
                  </legend>
                  <SelectField
                    label="Tipo de cobertura"
                    value={area.type}
                    onChange={(event) => {
                      const type = event.target.value as CoverageType;
                      setCoverage(
                        coverage.map((item) =>
                          item.key === key
                            ? { key, area: { ...emptyCoverage, type } }
                            : item,
                        ),
                      );
                    }}
                  >
                    <option value="BRASIL">Brasil</option>
                    <option value="STATE">UF</option>
                    <option value="CITY">Cidade</option>
                    <option value="CEP_RANGE">Faixa de CEP</option>
                  </SelectField>
                  {(area.type === "STATE" || area.type === "CITY") && (
                    <StateField
                      name={`area-${key}-state`}
                      defaultValue={area.state ?? ""}
                      required
                    />
                  )}
                  {area.type === "CITY" && (
                    <Field
                      label="Cidade"
                      name={`area-${key}-city`}
                      defaultValue={area.city ?? ""}
                      maxLength={100}
                      required
                    />
                  )}
                  {area.type === "CEP_RANGE" && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="CEP inicial"
                        name={`area-${key}-cepStart`}
                        defaultValue={area.cepStart ?? ""}
                        maxLength={9}
                        required
                      />
                      <Field
                        label="CEP final"
                        name={`area-${key}-cepEnd`}
                        defaultValue={area.cepEnd ?? ""}
                        maxLength={9}
                        required
                      />
                    </div>
                  )}
                  {canEdit && (
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() =>
                        setCoverage(coverage.filter((item) => item.key !== key))
                      }
                    >
                      Remover área
                    </Button>
                  )}
                </fieldset>
              ))}
              {canEdit && (
                <Button
                  disabled={coverage.length >= 100}
                  variant="outline"
                  type="button"
                  onClick={() =>
                    setCoverage([
                      ...coverage,
                      { key: nextKey.current++, area: emptyCoverage },
                    ])
                  }
                >
                  Adicionar área
                </Button>
              )}
            </section>
          )}
          {canEdit && (
            <Button type="submit">
              {pending ? "Aguarde…" : "Salvar alterações"}
            </Button>
          )}
        </fieldset>
        {notice && (
          <p role="status" className="mt-4 text-sm">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
