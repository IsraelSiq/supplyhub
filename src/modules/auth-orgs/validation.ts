import { z } from "zod";

export const states = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;

const cep = z
  .string()
  .trim()
  .regex(/^\d{5}-?\d{3}$/, "CEP inválido.")
  .transform((value) => value.replace("-", ""));
const state = z.enum(states);
const city = z.string().trim().min(1).max(100);
const addressLine = z.string().trim().min(1).max(240);
const email = z.string().trim().toLowerCase().max(254).email();

function validCnpj(cnpj: string) {
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (prefix: string) => {
    const sum = Array.from(prefix)
      .reverse()
      .reduce(
        (total, char, index) =>
          total + (char.charCodeAt(0) - 48) * (2 + (index % 8)),
        0,
      );
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  const first = digit(cnpj.slice(0, 12));
  return cnpj.endsWith(`${first}${digit(cnpj.slice(0, 12) + first)}`);
}

const cnpj = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^(?:[A-Z0-9]{12}\d{2}|[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2})$/,
    "CNPJ inválido.",
  )
  .transform((value) => value.replace(/[./-]/g, ""))
  .refine(validCnpj, "CNPJ inválido.");

const primaryAddress = { cep, state, city, addressLine };
const company = {
  cnpj,
  legalName: z.string().trim().min(1).max(200),
  kind: z.enum(["BUYER", "SUPPLIER", "HYBRID"]),
  ...primaryAddress,
};

const password = z.string().min(1).max(128);

export const loginInput = z.strictObject({ email, password });
export const registrationInput = z.strictObject({
  ...company,
  email,
  name: z.string().trim().min(1).max(150),
  password: password.min(12, "Use pelo menos 12 caracteres na senha."),
});

export const coverageInput = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("BRASIL") }),
    z.strictObject({ type: z.literal("STATE"), state }),
    z.strictObject({ type: z.literal("CITY"), state, city }),
    z.strictObject({
      type: z.literal("CEP_RANGE"),
      cepStart: cep,
      cepEnd: cep,
    }),
  ])
  .refine(
    (area) => area.type !== "CEP_RANGE" || area.cepStart <= area.cepEnd,
    "O CEP final não pode ser menor que o inicial.",
  );

const phone = z
  .string()
  .trim()
  .regex(/^\+?[\d() -]{8,19}$/)
  .nullable();
export const companyInput = z
  .strictObject({
    ...company,
    tradeName: z.string().trim().min(1).max(200).nullable(),
    email: email.nullable(),
    phone,
    whatsapp: phone,
    addresses: z
      .array(
        z.strictObject({
          label: z.string().trim().min(1).max(80),
          ...primaryAddress,
        }),
      )
      .max(25)
      .optional(),
    coverage: z.array(coverageInput).max(100),
  })
  .refine(
    (profile) => profile.kind !== "BUYER" || profile.coverage.length === 0,
    "A cobertura está disponível apenas para fornecedores.",
  );

export type CompanyInput = z.infer<typeof companyInput>;
export type RegistrationInput = z.infer<typeof registrationInput>;

export function companyFlags(kind: CompanyInput["kind"]) {
  return { isBuyer: kind !== "SUPPLIER", isSupplier: kind !== "BUYER" };
}
