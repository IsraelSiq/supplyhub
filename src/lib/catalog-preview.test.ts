import { describe, expect, it } from "vitest";
import { searchPreviewProducts } from "./catalog-preview";

describe("searchPreviewProducts", () => {
  it("ignores accents and case", () => {
    const names = searchPreviewProducts("LUVA NITRILICA").map((p) => p.name);
    expect(names).toContain("Luva de procedimento nitrílica M");
  });

  it("filters by segment", () => {
    const results = searchPreviewProducts("", "escritorio-limpeza");
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((p) => p.segmentName === "Escritório e limpeza")).toBe(
      true,
    );
  });

  it("flags restricted products with their required documents", () => {
    const [anestesico] = searchPreviewProducts("anestesico");
    expect(anestesico.restricted).toBe(true);
    expect(anestesico.requiredDocs).toEqual(["CRMV", "ALVARA", "MAPA"]);
  });

  it("lists which suppliers offer each product", () => {
    const [luva] = searchPreviewProducts("luva");
    expect(luva.supplierNames).toEqual([
      "VetSul Distribuidora",
      "Brasil Suprimentos",
    ]);
  });
});
