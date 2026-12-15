import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { states } from "./validation";

export function Field({
  label,
  ...props
}: ComponentProps<"input"> & { label: string }) {
  return (
    <label className="block space-y-1 text-sm font-medium">
      <span>{label}</span>
      <Input {...props} />
    </label>
  );
}

export function SelectField({
  label,
  children,
  ...props
}: ComponentProps<"select"> & { label: string }) {
  return (
    <label className="block space-y-1 text-sm font-medium">
      <span>{label}</span>
      <select
        {...props}
        className="border-input bg-background block h-9 w-full rounded-md border px-3"
      >
        {children}
      </select>
    </label>
  );
}

export function StateField(props: ComponentProps<"select">) {
  return (
    <SelectField label="UF" {...props}>
      <option value="">Selecione</option>
      {states.map((state) => (
        <option key={state}>{state}</option>
      ))}
    </SelectField>
  );
}

export function CompanyKind(props: ComponentProps<"select">) {
  return (
    <SelectField label="Atuação" {...props}>
      <option value="BUYER">Compradora</option>
      <option value="SUPPLIER">Fornecedora</option>
      <option value="HYBRID">Compradora e fornecedora</option>
    </SelectField>
  );
}

type Address = {
  cep: string | null;
  state: string | null;
  city: string | null;
  addressLine: string | null;
};

export function AddressFields({
  prefix = "",
  address,
}: {
  prefix?: string;
  address?: Address;
}) {
  return (
    <>
      <Field
        label="CEP"
        name={`${prefix}cep`}
        defaultValue={address?.cep ?? ""}
        maxLength={9}
        autoComplete={prefix ? undefined : "postal-code"}
        required
      />
      <StateField
        name={`${prefix}state`}
        defaultValue={address?.state ?? ""}
        required
      />
      <Field
        label="Cidade"
        name={`${prefix}city`}
        defaultValue={address?.city ?? ""}
        maxLength={100}
        required
      />
      <Field
        label="Logradouro, número e complemento"
        name={`${prefix}addressLine`}
        defaultValue={address?.addressLine ?? ""}
        maxLength={240}
        autoComplete={prefix ? undefined : "street-address"}
        required
      />
    </>
  );
}

export function inputValue(form: FormData, key: string) {
  return String(form.get(key) ?? "");
}

export function addressValues(form: FormData, prefix = "") {
  return {
    cep: inputValue(form, `${prefix}cep`),
    state: inputValue(form, `${prefix}state`),
    city: inputValue(form, `${prefix}city`),
    addressLine: inputValue(form, `${prefix}addressLine`),
  };
}

export async function sendForm(
  url: string,
  method: "POST" | "PUT",
  body?: object,
) {
  const response = await fetch(url, {
    method,
    ...(body && {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  });
  if (response.ok) return;
  const result = await response.json().catch(() => null);
  throw new Error(result?.error ?? "Não foi possível concluir a operação.");
}
