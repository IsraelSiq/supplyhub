import { z } from "zod";
import {
  BRAZILIAN_STATES,
  normalizeCep,
  stateFromCep,
} from "@/modules/catalog/coverage";
import { BASE_UNITS } from "@/modules/catalog/units";

export const quantity = z
  .number()
  .min(0.001)
  .max(100_000_000)
  .refine(
    (n) => Math.abs(n - Number(n.toFixed(3))) < 1e-10,
    "Informe até três casas decimais.",
  );
const item = z
  .object({
    productId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    description: z.string().trim().min(1).max(240).optional(),
    notes: z.string().trim().max(1000).optional(),
    quantity,
    unit: z.enum(BASE_UNITS).optional(),
  })
  .refine(
    (row) => !!(row.productId || row.description),
    "Descreva o item livre.",
  );

export const basketInput = z
  .object({
    cep: z
      .string()
      .regex(/^\d{5}-?\d{3}$/)
      .transform((cep) => normalizeCep(cep)!),
    state: z.enum(BRAZILIAN_STATES).optional(),
    city: z.string().trim().min(1).max(100).optional(),
    items: z.array(item).min(1).max(20),
  })
  .refine(
    ({ cep, state }) =>
      !state || !stateFromCep(cep) || state === stateFromCep(cep),
    "O CEP de entrega não pertence à UF informada.",
  );
export const sendInput = z.intersection(
  basketInput,
  z.object({
    title: z.string().trim().min(1).max(120),
    draftId: z.uuid().optional(),
    notes: z.string().trim().max(2000).optional(),
    deadlineAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
    mode: z.enum(["TARGETED", "BROADCAST"]),
    supplierIds: z.array(z.uuid()).max(50).default([]),
  }),
);
export type BasketInput = z.infer<typeof basketInput>;
export type SendInput = z.infer<typeof sendInput>;
