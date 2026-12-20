import { describe, expect, it } from "vitest";
import {
  buildCoverageAreaMatchSql,
  isSupplierEligibleForLocation,
  normalizeCep,
  normalizeState,
  resolveBuyerLocation,
  stateFromCep,
} from "./coverage";

describe("coverage normalization", () => {
  it("normalizes states and CEPs", () => {
    expect(normalizeState(" rs ")).toBe("RS");
    expect(normalizeState("XX")).toBeNull();
    expect(normalizeCep("90450-000")).toBe("90450000");
    expect(normalizeCep("123")).toBeNull();
  });

  it("infers Brazilian UF from CEP prefix", () => {
    expect(stateFromCep("01310-100")).toBe("SP");
    expect(stateFromCep("90450-000")).toBe("RS");
    expect(stateFromCep("88010-000")).toBe("SC");
    expect(stateFromCep("20040-002")).toBe("RJ");
  });

  it("resolves buyer location using CEP when UF is omitted", () => {
    expect(resolveBuyerLocation({ cep: "90450-000" })).toEqual({
      state: "RS",
      city: null,
      cep: "90450000",
    });
  });

  it("prefers the CEP UF and flags conflicting UF while dropping mismatched city", () => {
    expect(
      resolveBuyerLocation({
        state: "SP",
        city: "São Paulo",
        cep: "90450-000",
      }),
    ).toEqual({
      state: "RS",
      city: null,
      cep: "90450000",
      conflictingState: "SP",
    });
  });
});

describe("isSupplierEligibleForLocation", () => {
  const national = [
    {
      type: "BRASIL" as const,
      state: null,
      city: null,
      cepStart: null,
      cepEnd: null,
    },
  ];
  const southStates = [
    {
      type: "STATE" as const,
      state: "RS",
      city: null,
      cepStart: null,
      cepEnd: null,
    },
    {
      type: "STATE" as const,
      state: "SC",
      city: null,
      cepStart: null,
      cepEnd: null,
    },
  ];
  const cepRange = [
    {
      type: "CEP_RANGE" as const,
      state: null,
      city: null,
      cepStart: "01000000",
      cepEnd: "01599999",
    },
  ];
  const cityOnly = [
    {
      type: "CITY" as const,
      state: "SP",
      city: "São Paulo",
      cepStart: null,
      cepEnd: null,
    },
  ];

  it("matches BRASIL coverage for any UF or CEP", () => {
    expect(isSupplierEligibleForLocation(national, { state: "AM" })).toBe(true);
    expect(isSupplierEligibleForLocation(national, { cep: "90450-000" })).toBe(
      true,
    );
  });

  it("matches STATE coverage by explicit UF or inferred CEP", () => {
    expect(isSupplierEligibleForLocation(southStates, { state: "RS" })).toBe(
      true,
    );
    expect(
      isSupplierEligibleForLocation(southStates, { cep: "90450-000" }),
    ).toBe(true);
    expect(isSupplierEligibleForLocation(southStates, { state: "SP" })).toBe(
      false,
    );
  });

  it("matches CEP_RANGE inclusively", () => {
    expect(isSupplierEligibleForLocation(cepRange, { cep: "01310-100" })).toBe(
      true,
    );
    expect(isSupplierEligibleForLocation(cepRange, { cep: "04538-132" })).toBe(
      false,
    );
  });

  it("matches CITY coverage ignoring accents", () => {
    expect(
      isSupplierEligibleForLocation(cityOnly, {
        state: "SP",
        city: "sao paulo",
      }),
    ).toBe(true);
    expect(
      isSupplierEligibleForLocation(cityOnly, {
        state: "SP",
        city: "Campinas",
      }),
    ).toBe(false);
  });

  it("does not match CITY-only suppliers when UF conflicts with CEP", () => {
    const caxiasOnly = [
      {
        type: "CITY" as const,
        state: "RS",
        city: "Caxias do Sul",
        cepStart: null,
        cepEnd: null,
      },
    ];
    const conflict = { state: "SP", cep: "90450-000" };
    const resolved = resolveBuyerLocation(conflict);

    expect(isSupplierEligibleForLocation(southStates, conflict)).toBe(true);
    expect(isSupplierEligibleForLocation(southStates, resolved)).toBe(true);
    expect(isSupplierEligibleForLocation(caxiasOnly, conflict)).toBe(false);
    expect(isSupplierEligibleForLocation(caxiasOnly, resolved)).toBe(false);

    const sqlChunks = JSON.stringify(buildCoverageAreaMatchSql(resolved));
    expect(sqlChunks).toContain("sca.type = 'STATE'");
    expect(sqlChunks).not.toContain("sca.type = 'CITY'");
  });
});
