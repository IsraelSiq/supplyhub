import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  collectDescendantCategoryIds,
  slugify,
  wouldCreateCategoryCycle,
} from "./categories";
import { validateProductAttributes } from "./products";

describe("slugify", () => {
  it("removes accents and normalizes punctuation", () => {
    expect(slugify("Medicamentos Injetáveis & Cirúrgicos")).toBe(
      "medicamentos-injetaveis-cirurgicos",
    );
  });
});

describe("category tree helpers", () => {
  const flat = [
    { id: "root", parentId: null, name: "Medicamentos" },
    { id: "child-a", parentId: "root", name: "Injetáveis" },
    { id: "child-b", parentId: "root", name: "Antibióticos" },
    { id: "grandchild", parentId: "child-a", name: "Anestésicos" },
  ];

  it("builds a sorted tree with depth and path", () => {
    const tree = buildCategoryTree(flat);
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe("Medicamentos");
    expect(tree[0].depth).toBe(0);
    expect(tree[0].children.map((c) => c.name)).toEqual([
      "Antibióticos",
      "Injetáveis",
    ]);
    expect(tree[0].children[1].children[0].depth).toBe(2);
    expect(tree[0].children[1].children[0].path).toEqual([
      "Medicamentos",
      "Injetáveis",
      "Anestésicos",
    ]);
  });

  it("detects direct and indirect cycles", () => {
    expect(wouldCreateCategoryCycle(flat, "root", "root")).toBe(true);
    expect(wouldCreateCategoryCycle(flat, "root", "child-a")).toBe(true);
    expect(wouldCreateCategoryCycle(flat, "root", "grandchild")).toBe(true);
    expect(wouldCreateCategoryCycle(flat, "child-b", "child-a")).toBe(false);
    expect(wouldCreateCategoryCycle(flat, "grandchild", null)).toBe(false);
  });

  it("collects all descendant category ids", () => {
    expect(collectDescendantCategoryIds(flat, "root").sort()).toEqual([
      "child-a",
      "child-b",
      "grandchild",
      "root",
    ]);
    expect(collectDescendantCategoryIds(flat, "child-a").sort()).toEqual([
      "child-a",
      "grandchild",
    ]);
  });
});

describe("validateProductAttributes", () => {
  const schema = {
    especie: {
      label: "Espécie",
      type: "select" as const,
      options: ["Cães", "Gatos"],
    },
    gramatura: { label: "Gramatura", type: "number" as const, unit: "g/m²" },
    esteril: { label: "Estéril", type: "boolean" as const },
  };

  it("accepts valid typed attributes", () => {
    expect(
      validateProductAttributes(
        { especie: "Cães", gramatura: 75, esteril: true },
        schema,
      ),
    ).toEqual([]);
  });

  it("reports mismatched types and disallowed select options", () => {
    const errors = validateProductAttributes(
      { especie: "Equinos", gramatura: "pesado", esteril: "sim" },
      schema,
    );
    expect(errors).toHaveLength(3);
  });
});
