import { z } from "zod";
import { DOCUMENT_TYPES } from "@/modules/compliance/restriction";

export const notificationLinkSchema = z.url({ protocol: /^https?$/ }).refine(
  (link) => {
    const url = new URL(link);
    return !url.username && !url.password;
  },
  { message: "O link não pode conter credenciais." },
);

const inviteFields = z.object({
  supplierName: z.string().trim().min(1),
  buyerName: z.string().trim().min(1),
  itemCount: z.number().int().positive(),
});

export const rfqInviteSentSchema = z.object({
  type: z.literal("RFQ_INVITE_SENT"),
  payload: inviteFields.extend({ link: notificationLinkSchema }),
});

export const quoteSubmittedSchema = z.object({
  type: z.literal("QUOTE_SUBMITTED"),
  payload: z.object({
    buyerName: z.string().trim().min(1),
    supplierName: z.string().trim().min(1),
    rfqReference: z.string().trim().min(1),
    link: notificationLinkSchema,
  }),
});

export const orderConfirmedSchema = z.object({
  type: z.literal("ORDER_CONFIRMED"),
  payload: z.object({
    recipientName: z.string().trim().min(1),
    orderReference: z.string().trim().min(1),
    link: notificationLinkSchema,
  }),
});

export const orderStatusUpdatedSchema = z.object({
  type: z.literal("ORDER_STATUS_UPDATED"),
  payload: z.object({
    recipientName: z.string().trim().min(1),
    orderReference: z.string().trim().min(1),
    statusLabel: z.string().trim().min(1),
    reason: z.string().trim().min(1).optional(),
    link: notificationLinkSchema,
  }),
});

export const orderReceiptRecordedSchema = z.object({
  type: z.literal("ORDER_RECEIPT_RECORDED"),
  payload: z.object({
    recipientName: z.string().trim().min(1),
    orderReference: z.string().trim().min(1),
    location: z.string().trim().min(1),
    hasDivergences: z.boolean(),
    link: notificationLinkSchema,
  }),
});

const rfqNegotiationUpdatedSchema = z.object({
  type: z.literal("RFQ_NEGOTIATION_UPDATED"),
  payload: z.object({
    senderName: z.string().trim().min(1),
    link: notificationLinkSchema,
  }),
});

const supplierDocumentExpiringSchema = z.object({
  type: z.literal("SUPPLIER_DOCUMENT_EXPIRING"),
  payload: z.object({
    documentType: z.enum(DOCUMENT_TYPES),
    validUntil: z.iso.date(),
    threshold: z.literal([30, 7]),
  }),
});

export const requisitionApprovedSchema = z.object({
  type: z.literal("REQUISITION_APPROVED"),
  payload: z.object({
    requesterName: z.string().trim().min(1),
    approverName: z.string().trim().min(1),
    requisitionTitle: z.string().trim().min(1),
    link: notificationLinkSchema,
  }),
});

export const requisitionRejectedSchema = z.object({
  type: z.literal("REQUISITION_REJECTED"),
  payload: z.object({
    requesterName: z.string().trim().min(1),
    approverName: z.string().trim().min(1),
    requisitionTitle: z.string().trim().min(1),
    reason: z.string().trim().min(1),
    link: notificationLinkSchema,
  }),
});

export const notificationEventSchema = z.discriminatedUnion("type", [
  rfqInviteSentSchema,
  quoteSubmittedSchema,
  orderConfirmedSchema,
  orderStatusUpdatedSchema,
  orderReceiptRecordedSchema,
  rfqNegotiationUpdatedSchema,
  requisitionApprovedSchema,
  requisitionRejectedSchema,
  supplierDocumentExpiringSchema,
]);

export type RfqInviteSent = z.infer<typeof rfqInviteSentSchema>;
export type QuoteSubmitted = z.infer<typeof quoteSubmittedSchema>;
export type OrderConfirmed = z.infer<typeof orderConfirmedSchema>;
export type OrderStatusUpdated = z.infer<typeof orderStatusUpdatedSchema>;
export type OrderReceiptRecorded = z.infer<typeof orderReceiptRecordedSchema>;
export type RequisitionApproved = z.infer<typeof requisitionApprovedSchema>;
export type RequisitionRejected = z.infer<typeof requisitionRejectedSchema>;
export type NotificationEvent = z.infer<typeof notificationEventSchema>;

export const queuedEventSchema = z.discriminatedUnion("type", [
  rfqInviteSentSchema.extend({
    payload: inviteFields.extend({ inviteId: z.uuid() }).strict(),
  }),
  quoteSubmittedSchema,
  orderConfirmedSchema,
  orderStatusUpdatedSchema,
  orderReceiptRecordedSchema,
  rfqNegotiationUpdatedSchema,
  requisitionApprovedSchema,
  requisitionRejectedSchema,
  supplierDocumentExpiringSchema,
]);

export const notificationChannelSchema = z.enum([
  "EMAIL",
  "WHATSAPP_LINK",
  "IN_APP",
]);

export type NotificationChannel = z.infer<typeof notificationChannelSchema>;

const outboxMetadataSchema = z.object({
  aggregateType: z.string().trim().min(1).max(60),
  aggregateId: z.uuid(),
  channel: notificationChannelSchema,
  recipientEmail: z.email().optional(),
  phone: z.string().trim().min(1).nullish(),
  idempotencyKey: z.string().trim().min(1).max(256).optional(),
  correlationId: z.string().trim().min(8).max(64).optional(),
  maxAttempts: z.number().int().min(1).max(20).optional(),
  availableAt: z.date().optional(),
});

export const outboxEventInputSchema = z
  .intersection(queuedEventSchema, outboxMetadataSchema)
  .refine((input) => input.channel !== "EMAIL" || !!input.recipientEmail, {
    path: ["recipientEmail"],
    message: "O canal de e-mail exige um destinatário.",
  });

export type OutboxEventInput = z.infer<typeof outboxEventInputSchema>;
