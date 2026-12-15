import {
  priceForQuantity,
  type PriceTier,
} from "@/modules/catalog/price-tiers";
import { normalizeUnitPriceCents } from "@/modules/catalog/units";

export type Demand = { id: string; quantity: string };
export type SupplyLine = {
  id: string;
  rfqItemId: string;
  availability: "AVAILABLE" | "EQUIVALENT" | "UNAVAILABLE";
  packQuantity: string;
  unitPriceCents: number | null;
  tiers: PriceTier[];
};
export type Supply = {
  id: string;
  freightType: "CIF" | "FIXED" | "FOB";
  freightCents: number | null;
  freeFreightAboveCents: number | null;
  minOrderCents: number | null;
  lines: SupplyLine[];
};
export type PricedLine = NonNullable<ReturnType<typeof priceLine>>;
export type Award = {
  quoteId: string;
  lines: PricedLine[];
  subtotalCents: number;
  freightCents: number;
  freightUnknown: boolean;
};
export type Plan = {
  awards: Award[];
  totalCents: number;
  freightUnknown: boolean;
};

export const safeLineTotal = Math.floor(Number.MAX_SAFE_INTEGER / 40);

export function priceLine(item: Demand, line: SupplyLine) {
  if (line.availability === "UNAVAILABLE" || line.unitPriceCents === null)
    return null;
  const requested = Math.round(Number(item.quantity) * 1000);
  const conversion = Math.round(Number(line.packQuantity) * 1000);
  if (requested <= 0 || conversion <= 0) return null;
  const packs = Math.ceil(requested / conversion);
  if (packs > 99_999_999_999) return null;
  const packPriceCents =
    priceForQuantity(line.tiers, packs) ?? line.unitPriceCents;
  const totalCents = packs * packPriceCents;
  if (!Number.isSafeInteger(totalCents) || totalCents > safeLineTotal)
    return null;
  return {
    rfqItemId: item.id,
    quoteItemId: line.id,
    packs,
    packPriceCents,
    totalCents,
    normalizedUnitPriceCents: normalizeUnitPriceCents(
      packPriceCents,
      Number(line.packQuantity),
    ),
  };
}

export function shipping(quote: Supply, subtotalCents: number) {
  return {
    freightCents:
      quote.freightType === "FOB" ||
      (quote.freeFreightAboveCents !== null &&
        subtotalCents >= quote.freeFreightAboveCents)
        ? 0
        : (quote.freightCents ?? 0),
    freightUnknown: quote.freightType === "FOB",
  };
}

function makePlan(
  offers: Supply[],
  groups: PricedLine[][],
  subtotals: number[],
): Plan {
  const awards = offers.flatMap((offer, q) =>
    groups[q]?.length
      ? [
          {
            quoteId: offer.id,
            lines: [...groups[q]],
            subtotalCents: subtotals[q],
            ...shipping(offer, subtotals[q]),
          },
        ]
      : [],
  );
  return {
    awards,
    totalCents: awards.reduce(
      (total, row) => total + row.subtotalCents + row.freightCents,
      0,
    ),
    freightUnknown: awards.some((row) => row.freightUnknown),
  };
}

function better(candidate: Plan, best: Plan | null) {
  return (
    !best ||
    candidate.totalCents < best.totalCents ||
    (candidate.totalCents === best.totalCents &&
      (Number(candidate.freightUnknown) < Number(best.freightUnknown) ||
        (candidate.freightUnknown === best.freightUnknown &&
          candidate.awards.length < best.awards.length)))
  );
}

export function compare(
  items: Demand[],
  offers: Supply[],
  nodeLimit = 100_000,
): { single: Plan | null; split: Plan | null; splitExact: boolean } {
  const options = items
    .map((item) =>
      offers
        .flatMap((offer, q) => {
          const line = offer.lines.find((row) => row.rfqItemId === item.id);
          const cost = line && priceLine(item, line);
          return cost ? [{ q, cost }] : [];
        })
        .sort((a, b) => a.cost.totalCents - b.cost.totalCents),
    )
    .sort((a, b) => a.length - b.length);
  if (!items.length || options.some((row) => row.length === 0))
    return { single: null, split: null, splitExact: true };

  let single: Plan | null = null;
  offers.forEach((offer, q) => {
    const lines = options.flatMap((row) =>
      row.filter((option) => option.q === q).map(({ cost }) => cost),
    );
    const subtotal = lines.reduce((total, line) => total + line.totalCents, 0);
    if (lines.length !== items.length || subtotal < (offer.minOrderCents ?? 0))
      return;
    const candidate = makePlan([offer], [lines], [subtotal]);
    if (better(candidate, single)) single = candidate;
  });

  const suffixMin = Array<number>(items.length + 1).fill(0);
  const suffixPossible = Array.from({ length: items.length + 1 }, () =>
    offers.map(() => 0),
  );
  for (let i = items.length - 1; i >= 0; i--) {
    suffixMin[i] = suffixMin[i + 1] + options[i][0].cost.totalCents;
    suffixPossible[i] = [...suffixPossible[i + 1]];
    options[i].forEach(({ q, cost }) => {
      suffixPossible[i][q] += cost.totalCents;
    });
  }
  const subtotals = offers.map(() => 0);
  const groups: PricedLine[][] = offers.map(() => []);
  let best: Plan | null = single;
  let nodes = 0;
  let splitExact = true;

  function visit(index: number, subtotal: number) {
    if (++nodes > nodeLimit) {
      splitExact = false;
      return;
    }
    const lowerBound = subtotal + suffixMin[index];
    if (
      best &&
      (lowerBound > best.totalCents ||
        (lowerBound === best.totalCents &&
          !best.freightUnknown &&
          best.awards.length === 1))
    )
      return;
    for (let q = 0; q < groups.length; q++) {
      if (
        groups[q].length &&
        subtotals[q] + suffixPossible[index][q] < (offers[q].minOrderCents ?? 0)
      )
        return;
    }
    if (index === options.length) {
      const candidate = makePlan(offers, groups, subtotals);
      if (better(candidate, best)) best = candidate;
      return;
    }
    for (const { q, cost } of options[index]) {
      groups[q].push(cost);
      subtotals[q] += cost.totalCents;
      visit(index + 1, subtotal + cost.totalCents);
      subtotals[q] -= cost.totalCents;
      groups[q].pop();
      if (!splitExact) break;
    }
  }
  visit(0, 0);
  return { single, split: best, splitExact };
}
