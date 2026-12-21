import { z } from "zod";
import {
  BRAZILIAN_STATES,
  normalizeCep,
  stateFromCep,
} from "@/modules/catalog/coverage";
import { BASE_UNITS } from "@/modules/catalog/units";
import { quantity } from "@/modules/rfq/input";

export const REQUISITION_URGENCIES = [
  "LOW",
  "NORMAL",
  "HIGH",
  "URGENT",
] as const;

export const REQUISITION_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "CONVERTED",
  "CANCELLED",
] as const;

export type RequisitionUrgency = (typeof REQUISITION_URGENCIES)[number];
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

export const requisitionItemInput = z
  .object({
    productId: z.uuid().optional(),
    description: z.string().trim().max(240).optional(),
    specifications: optionalText(1000),
    quantity,
    unit: z.enum(BASE_UNITS).optional(),
  })
  .superRefine((item, ctx) => {
    const desc = item.description?.trim() ?? "";
    if (!item.productId && desc.length < 3) {
      ctx.addIssue({
        code: "custom",
        path: ["description"],
        message: "Descreva o item livre com pelo menos 3 caracteres.",
      });
    }
  });

const optionalCep = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined))
  .refine(
    (value) => !value || /^\d{5}-?\d{3}$/.test(value),
    "Informe um CEP válido com 8 dígitos.",
  )
  .transform((value) => (value ? normalizeCep(value) : undefined));

const requisitionBaseSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Informe um título com pelo menos 3 caracteres.")
      .max(120, "O título deve ter no máximo 120 caracteres."),
    justification: z
      .string()
      .trim()
      .min(5, "Informe uma justificativa com pelo menos 5 caracteres.")
      .max(2000, "A justificativa deve ter no máximo 2000 caracteres."),
    costCenter: optionalText(120),
    urgency: z.enum(REQUISITION_URGENCIES).default("NORMAL"),
    deliveryCep: optionalCep,
    deliveryState: z.enum(BRAZILIAN_STATES).optional(),
    deliveryCity: optionalText(100),
    items: z
      .array(requisitionItemInput)
      .min(1, "Adicione pelo menos um item à requisição.")
      .max(20, "A requisição aceita no máximo 20 itens."),
  })
  .refine(
    ({ deliveryCep, deliveryState }) =>
      !deliveryCep ||
      !deliveryState ||
      !stateFromCep(deliveryCep) ||
      deliveryState === stateFromCep(deliveryCep),
    {
      path: ["deliveryState"],
      message: "O CEP de entrega não pertence à UF informada.",
    },
  );

export const createRequisitionInput = requisitionBaseSchema.and(
  z.object({
    submit: z.boolean().optional().default(false),
  }),
);

export const updateRequisitionInput = requisitionBaseSchema;

export const requisitionDecisionInput = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    reason: optionalText(1000),
  })
  .superRefine((input, ctx) => {
    if (
      input.decision === "REJECT" &&
      (!input.reason || input.reason.length < 3)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Informe o motivo da rejeição com pelo menos 3 caracteres.",
      });
    }
  });

export const cancelRequisitionInput = z.object({
  reason: optionalText(1000),
});

export const listRequisitionsFilter = z.object({
  status: z.enum(REQUISITION_STATUSES).optional(),
});

export type RequisitionItemInput = z.infer<typeof requisitionItemInput>;
export type CreateRequisitionInput = z.infer<typeof createRequisitionInput>;
export type UpdateRequisitionInput = z.infer<typeof updateRequisitionInput>;
export type RequisitionDecisionInput = z.infer<typeof requisitionDecisionInput>;
export type CancelRequisitionInput = z.infer<typeof cancelRequisitionInput>;
