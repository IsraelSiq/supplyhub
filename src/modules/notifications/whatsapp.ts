import { DOCUMENT_TYPE_LABELS } from "@/modules/compliance/restriction";
import type {
  NotificationEvent,
  OrderConfirmed,
  QuoteSubmitted,
  RequisitionApproved,
  RequisitionRejected,
} from "./events";

/**
 * Phase 1 WhatsApp channel: a click-to-chat link (wa.me) with a prefilled
 * message. The official WhatsApp Cloud API comes later.
 */
export function normalizeBrazilianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if (
    (digits.length === 12 || digits.length === 13) &&
    digits.startsWith("55")
  ) {
    return digits;
  }
  throw new Error(`Telefone inválido: ${phone}`);
}

export function buildWhatsAppLink(
  phone: string | null,
  message: string,
): string {
  const text = encodeURIComponent(message);
  if (!phone) return `https://wa.me/?text=${text}`;
  return `https://wa.me/${normalizeBrazilianPhone(phone)}?text=${text}`;
}

export function rfqInviteWhatsAppMessage(params: {
  supplierName: string;
  buyerName: string;
  itemCount: number;
  link: string;
}): string {
  const itens = params.itemCount === 1 ? "1 item" : `${params.itemCount} itens`;
  return [
    `Olá, ${params.supplierName}!`,
    `${params.buyerName} enviou uma cotação com ${itens} pelo SupplyHub.`,
    `Responda pelo link: ${params.link}`,
  ].join("\n");
}

export function quoteSubmittedWhatsAppMessage(
  params: QuoteSubmitted["payload"],
): string {
  return [
    `Olá, ${params.buyerName}!`,
    `${params.supplierName} enviou uma nova proposta para a cotação ${params.rfqReference} pelo SupplyHub.`,
    `Veja a proposta: ${params.link}`,
  ].join("\n");
}

export function orderConfirmedWhatsAppMessage(
  params: OrderConfirmed["payload"],
): string {
  return [
    `Olá, ${params.recipientName}!`,
    `O pedido ${params.orderReference} foi confirmado no SupplyHub.`,
    `Acompanhe o pedido: ${params.link}`,
  ].join("\n");
}

export function requisitionApprovedWhatsAppMessage(
  params: RequisitionApproved["payload"],
): string {
  return [
    `Olá, ${params.requesterName}!`,
    `${params.approverName} aprovou a requisição "${params.requisitionTitle}" no SupplyHub.`,
    `Abrir requisição: ${params.link}`,
  ].join("\n");
}

export function requisitionRejectedWhatsAppMessage(
  params: RequisitionRejected["payload"],
): string {
  return [
    `Olá, ${params.requesterName}!`,
    `${params.approverName} rejeitou a requisição "${params.requisitionTitle}" no SupplyHub.`,
    `Motivo: ${params.reason}`,
    `Revisar requisição: ${params.link}`,
  ].join("\n");
}

export function eventWhatsAppMessage(event: NotificationEvent): string {
  switch (event.type) {
    case "RFQ_INVITE_SENT":
      return rfqInviteWhatsAppMessage(event.payload);
    case "QUOTE_SUBMITTED":
      return quoteSubmittedWhatsAppMessage(event.payload);
    case "ORDER_CONFIRMED":
      return orderConfirmedWhatsAppMessage(event.payload);
    case "ORDER_STATUS_UPDATED":
      return `Olá, ${event.payload.recipientName}! O pedido ${event.payload.orderReference} mudou para "${event.payload.statusLabel}". Acompanhe: ${event.payload.link}`;
    case "ORDER_RECEIPT_RECORDED":
      return `Olá, ${event.payload.recipientName}! Recebimento registrado para o pedido ${event.payload.orderReference} em ${event.payload.location}. Ver: ${event.payload.link}`;
    case "RFQ_NEGOTIATION_UPDATED":
      return `Há uma atualização na negociação de cotação: ${event.payload.link}`;
    case "SUPPLIER_DOCUMENT_EXPIRING":
      return `${DOCUMENT_TYPE_LABELS[event.payload.documentType]} vence em ${event.payload.validUntil}.`;
    case "REQUISITION_APPROVED":
      return requisitionApprovedWhatsAppMessage(event.payload);
    case "REQUISITION_REJECTED":
      return requisitionRejectedWhatsAppMessage(event.payload);
  }
}

export function buildEventWhatsAppLink(
  event: NotificationEvent,
  phone: string | null = null,
): string {
  return buildWhatsAppLink(phone, eventWhatsAppMessage(event));
}
