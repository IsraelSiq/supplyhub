import { describe, expect, it } from "vitest";
import { compare, priceLine, type Supply, type SupplyLine } from "./comparison";

const items = [
  { id: "a", quantity: "11" },
  { id: "b", quantity: "1" },
];

function line(
  id: string,
  price: number,
  extra: Partial<SupplyLine> = {},
): SupplyLine {
  return {
    id,
    rfqItemId: id,
    availability: "AVAILABLE",
    unitPriceCents: price,
    tiers: [],
    packQuantity: "1",
    ...extra,
  };
}

function offer(
  id: string,
  lines: SupplyLine[],
  extra: Partial<Supply> = {},
): Supply {
  return {
    id,
    lines,
    freightType: "CIF",
    freightCents: 0,
    freeFreightAboveCents: null,
    minOrderCents: 0,
    ...extra,
  };
}

describe("comparador de propostas", () => {
  it("arredonda embalagens, aplica a faixa e normaliza o preço por unidade base", () => {
    expect(
      priceLine(
        items[0],
        line("a", 1000, {
          packQuantity: "5",
          tiers: [{ minQuantity: 3, maxQuantity: 5, unitPriceCents: 800 }],
        }),
      ),
    ).toMatchObject({
      packs: 3,
      packPriceCents: 800,
      normalizedUnitPriceCents: 160,
      totalCents: 2400,
    });
    expect(
      priceLine(
        { id: "a", quantity: "0.6" },
        line("a", 3, { packQuantity: "0.2" }),
      ),
    ).toMatchObject({ packs: 3, totalCents: 9 });
  });

  it("encontra o split global sem quebrar o mínimo e considera frete por fornecedor", () => {
    const a = offer("1", [line("a", 100), line("b", 3000)], {
      freightType: "FIXED",
      freightCents: 300,
      freeFreightAboveCents: 2000,
    });
    const b = offer("2", [line("a", 300), line("b", 200)], {
      minOrderCents: 500,
    });
    const c = offer("3", [line("b", 600)], { freightType: "FOB" });
    const plans = compare(items, [a, b, c]);
    expect(plans.single?.totalCents).toBe(3500);
    expect(plans.split).toMatchObject({
      totalCents: 2000,
      freightUnknown: true,
      awards: [{ quoteId: "1", freightCents: 300 }, { quoteId: "3" }],
    });
    expect(
      compare(items, [a, b, { ...c, freightType: "FIXED", freightCents: 4000 }])
        .split?.awards[0].quoteId,
    ).toBe("2");
  });

  it("não confirma ótimo quando a busca foi interrompida nem aceita itens sem preço", () => {
    expect(
      compare(items, [offer("1", [line("a", 100), line("b", 100)])], 0)
        .splitExact,
    ).toBe(false);
    expect(compare(items, [offer("1", [line("a", 1)])]).split).toBeNull();
  });
});
