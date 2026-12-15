import { describe, expect, it } from "vitest";
import { hasPermission } from "./rbac";
import {
  companyFlags,
  companyInput,
  coverageInput,
  registrationInput,
} from "./validation";

const registration = {
  email: " Owner@Example.com ",
  name: "Responsável",
  password: "uma senha suficientemente longa",
  cnpj: "11.222.333/0001-81",
  legalName: "Exemplo LTDA",
  kind: "HYBRID",
  cep: "01001-000",
  state: "SP",
  city: "São Paulo",
  addressLine: "Praça da Sé, 1",
};

describe("cadastro PJ", () => {
  it("valida e normaliza CNPJ, e-mail e CEP", () => {
    expect(registrationInput.parse(registration)).toMatchObject({
      cnpj: "11222333000181",
      email: "owner@example.com",
      cep: "01001000",
    });
    expect(
      registrationInput.parse({ ...registration, cnpj: "12.ABC.345/01DE-35" })
        .cnpj,
    ).toBe("12ABC34501DE35");
  });

  it.each([
    { cnpj: "11.222.333/0001-80" },
    { cnpj: "00.000.000/0000-00" },
    { cep: "001" },
    { state: "XX" },
    { password: "curta" },
    { role: "ADMIN" },
    { organizationId: "outra-empresa" },
  ])("não aceita dados inválidos ou campos privilegiados: %o", (invalid) => {
    expect(
      registrationInput.safeParse({ ...registration, ...invalid }).success,
    ).toBe(false);
  });

  it("mapeia atuação compradora, fornecedora e híbrida", () => {
    expect(companyFlags("BUYER")).toEqual({ isBuyer: true, isSupplier: false });
    expect(companyFlags("SUPPLIER")).toEqual({
      isBuyer: false,
      isSupplier: true,
    });
    expect(companyFlags("HYBRID")).toEqual({ isBuyer: true, isSupplier: true });
  });
});

describe("cobertura", () => {
  it.each([
    { type: "BRASIL" },
    { type: "STATE", state: "SP" },
    { type: "CITY", state: "SP", city: "São Paulo" },
    { type: "CEP_RANGE", cepStart: "01000-000", cepEnd: "02000-000" },
  ])("aceita o tipo %o", (area) => {
    expect(coverageInput.safeParse(area).success).toBe(true);
  });

  it.each([
    { type: "BRASIL", state: "SP" },
    { type: "CITY", city: "São Paulo" },
    { type: "CEP_RANGE", cepStart: "02000-000", cepEnd: "01000-000" },
  ])("rejeita o tipo malformado %o", (area) => {
    expect(coverageInput.safeParse(area).success).toBe(false);
  });

  it("rejeita cobertura para uma compradora que não é fornecedora", () => {
    const { cnpj, kind, legalName, cep, state, city, addressLine, email } =
      registration;
    expect(
      companyInput.safeParse({
        cnpj,
        legalName,
        cep,
        state,
        city,
        addressLine,
        email,
        kind: kind === "HYBRID" ? "BUYER" : kind,
        addresses: [],
        tradeName: null,
        phone: null,
        whatsapp: null,
        coverage: [{ type: "BRASIL" }],
      }).success,
    ).toBe(false);
  });
});

describe("RBAC do perfil", () => {
  it.each([
    ["OWNER", true],
    ["ADMIN", true],
    ["BUYER_AGENT", false],
    ["SALES_AGENT", false],
    ["VIEWER", false],
  ] as const)("atribui o acesso correto a %s", (role, canEdit) => {
    expect(hasPermission(role, "company:read")).toBe(true);
    expect(hasPermission(role, "company:write")).toBe(canEdit);
  });
});
