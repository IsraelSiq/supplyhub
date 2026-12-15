import { z } from "zod";
import {
  freightType,
  itemAvailability,
  paymentMethod,
} from "@/db/schema/enums";
import { validatePriceTiers } from "@/modules/catalog/price-tiers";
import { quantity } from "@/modules/rfq/input";

const cents = z.number().int().min(0).max(1_000_000_000);
const days = z.number().int().min(0).max(3650);
const packs = z.number().int().min(1).max(1_000_000_000);
const optionalText = z.string().trim().min(1).max(240).optional();
const tier = z.object({
  minQuantity: packs,
  maxQuantity: packs.nullable(),
  unitPriceCents: cents,
});

const quoteItem = z
  .object({
    rfqItemId: z.uuid(),
    availability: z.enum(itemAvailability.enumValues),
    equivalentDescription: optionalText,
    equivalentBrand: optionalText,
    packUnit: z.string().trim().min(1).max(32).optional(),
    packQuantity: quantity.optional(),
    unitPriceCents: cents.optional(),
    tiers: z.array(tier).max(10).default([]),
  })
  .superRefine((item, ctx) => {
    const error = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (item.availability === "UNAVAILABLE") return;
    if (
      !item.packUnit ||
      !item.packQuantity ||
      item.unitPriceCents === undefined
    )
      error(
        "Informe o preço e a conversão da embalagem para cada item disponível.",
      );
    if (
      item.availability === "EQUIVALENT" &&
      (!item.equivalentDescription || !item.equivalentBrand)
    )
      error("Informe a descrição e a marca do produto equivalente.");
    validatePriceTiers(item.tiers).forEach(error);
  });

const terms = z
  .object({
    method: z.enum(paymentMethod.enumValues),
    dueDays: z.array(days).max(24).default([]),
    installments: z.number().int().min(1).max(24).default(1),
    discountBps: z.number().int().min(0).max(10_000).default(0),
    requiresCreditAnalysis: z.boolean().default(false),
    notes: optionalText,
  })
  .refine(
    ({ method, dueDays }) =>
      method !== "BOLETO_FATURADO" || dueDays.some((day) => day > 0),
    "Informe os prazos para boleto faturado.",
  );

export const quoteInput = z
  .object({
    items: z.array(quoteItem).min(1).max(20),
    freightType: z.enum(freightType.enumValues),
    freightCents: cents.optional(),
    freeFreightAboveCents: cents.optional(),
    minOrderCents: cents.default(0),
    deliveryDays: days,
    validUntil: z.iso.date(),
    paymentTerms: z.array(terms).min(1).max(12),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine(
    ({ freightType, freightCents }) =>
      freightType !== "FIXED" || freightCents !== undefined,
    "Informe o valor do frete fixo.",
  )
  .refine(
    ({ freightType, freeFreightAboveCents }) =>
      freightType !== "FOB" || freeFreightAboveCents === undefined,
    "Use CIF ou frete fixo para oferecer frete grátis acima de um valor.",
  );
export type QuoteInput = z.infer<typeof quoteInput>;
export function businessDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
  }).format(now);
}
