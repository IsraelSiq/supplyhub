import { z } from "zod";
import { sideInput } from "@/modules/rfq/http";

export const ORDER_ATTACHMENT_KINDS = [
  "INVOICE",
  "BOLETO",
  "DELIVERY_PROOF",
  "DIVERGENCE_EVIDENCE",
  "OTHER",
] as const;

export const ORDER_DIVERGENCE_REASONS = [
  "SHORTAGE",
  "EXCESS",
  "DAMAGED",
  "WRONG_ITEM",
  "QUALITY_ISSUE",
  "OTHER",
] as const;

export const ORDER_TRANSITION_STATUSES = [
  "CONFIRMED",
  "INVOICED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderTransitionStatus = (typeof ORDER_TRANSITION_STATUSES)[number];
export type OrderAttachmentKind = (typeof ORDER_ATTACHMENT_KINDS)[number];
export type OrderDivergenceReason = (typeof ORDER_DIVERGENCE_REASONS)[number];

const nonNegativeQuantity = z
  .number()
  .finite()
  .min(0)
  .max(99_999_999_999)
  .refine((value) => Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6, {
    message: "A quantidade aceita no máximo 3 casas decimais.",
  });

const positiveQuantity = nonNegativeQuantity.refine((value) => value > 0, {
  message: "A quantidade deve ser maior que zero.",
});

export const orderStatusTransitionInput = z.object({
  status: z.preprocess(
    (value) => (value === "CANCELED" ? "CANCELLED" : value),
    z.enum(ORDER_TRANSITION_STATUSES),
  ),
  side: sideInput.optional(),
  reason: z.string().trim().min(3).max(500).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export const orderAttachmentMetaInput = z.object({
  side: sideInput,
  kind: z.enum(ORDER_ATTACHMENT_KINDS).default("OTHER"),
  label: z.string().trim().min(1).max(120).optional(),
  eventId: z.uuid().optional(),
  receiptId: z.uuid().optional(),
});

export const orderReceiptItemInput = z
  .object({
    purchaseOrderItemId: z.uuid(),
    acceptedQuantity: nonNegativeQuantity.default(0),
    rejectedQuantity: nonNegativeQuantity.default(0),
    rejectionReason: z.enum(ORDER_DIVERGENCE_REASONS).optional(),
    excessJustification: z.string().trim().min(5).max(1000).optional(),
    notes: z.string().trim().min(1).max(1000).optional(),
  })
  .refine(
    (item) => item.rejectedQuantity === 0 || item.rejectionReason !== undefined,
    {
      path: ["rejectionReason"],
      message: "Informe o motivo da rejeição para itens rejeitados.",
    },
  );

export const orderReceiptInput = z
  .object({
    receivedAt: z.iso.datetime({ offset: true }).optional(),
    location: z.string().trim().min(2).max(200),
    notes: z.string().trim().min(1).max(1000).optional(),
    idempotencyKey: z.string().trim().min(1).max(128),
    correctsReceiptId: z.uuid().optional(),
    correctionReason: z.string().trim().min(3).max(500).optional(),
    finalizeOrder: z.boolean().optional(),
    items: z.array(orderReceiptItemInput).min(1).max(200),
  })
  .refine(
    (data) =>
      (data.correctsReceiptId === undefined &&
        data.correctionReason === undefined) ||
      (data.correctsReceiptId !== undefined &&
        data.correctionReason !== undefined),
    {
      path: ["correctionReason"],
      message: "Correção de recebimento exige o motivo da correção.",
    },
  );

export const orderDivergenceInput = z.object({
  purchaseOrderItemId: z.uuid(),
  receiptId: z.uuid().optional(),
  reason: z.enum(ORDER_DIVERGENCE_REASONS),
  quantity: positiveQuantity,
  description: z.string().trim().min(3).max(1000),
});

export const resolveOrderDivergenceInput = z.object({
  status: z.enum(["RESOLVED", "WAIVED"]),
  resolutionNotes: z.string().trim().min(3).max(1000),
});
