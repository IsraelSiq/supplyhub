import { DOCUMENT_TYPE_LABELS } from "@/modules/compliance/restriction";
import type { NotificationEvent } from "./events";

export type EmailTemplate = { subject: string; html: string; text: string };

const htmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

function template(
  subject: string,
  greeting: string,
  body: string,
  action: string,
  link: string,
): EmailTemplate {
  return {
    subject,
    text: [greeting, body, `${action}: ${link}`, "Equipe SupplyHub"].join(
      "\n\n",
    ),
    html: `<p>${escapeHtml(greeting)}</p><p>${escapeHtml(body)}</p><p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p><p>Equipe SupplyHub</p>`,
  };
}

export function renderNotificationEmail(
  event: NotificationEvent,
): EmailTemplate {
  switch (event.type) {
    case "RFQ_INVITE_SENT": {
      const { supplierName, buyerName, itemCount, link } = event.payload;
      const items = itemCount === 1 ? "1 item" : `${itemCount} itens`;
      return template(
        "Convite para cotação no SupplyHub",
        `Olá, ${supplierName}!`,
        `${buyerName} solicitou uma cotação com ${items}. Use seu link pessoal para responder sem fazer login.`,
        "Responder à cotação",
        link,
      );
    }
    case "QUOTE_SUBMITTED": {
      const { buyerName, supplierName, rfqReference, link } = event.payload;
      return template(
        "Nova proposta recebida no SupplyHub",
        `Olá, ${buyerName}!`,
        `${supplierName} enviou uma proposta para a cotação ${rfqReference}.`,
        "Consultar proposta",
        link,
      );
    }
    case "ORDER_CONFIRMED": {
      const { recipientName, orderReference, link } = event.payload;
      return template(
        "Pedido fechado no SupplyHub",
        `Olá, ${recipientName}!`,
        `O pedido ${orderReference} foi confirmado.`,
        "Acompanhar pedido",
        link,
      );
    }
    case "ORDER_STATUS_UPDATED": {
      const { recipientName, orderReference, statusLabel, reason, link } =
        event.payload;
      const body = reason
        ? `O pedido ${orderReference} mudou para "${statusLabel}". Motivo: ${reason}`
        : `O pedido ${orderReference} mudou para "${statusLabel}".`;
      return template(
        `Atualização do pedido ${orderReference} no SupplyHub`,
        `Olá, ${recipientName}!`,
        body,
        "Acompanhar pedido",
        link,
      );
    }
    case "ORDER_RECEIPT_RECORDED": {
      const { recipientName, orderReference, location, hasDivergences, link } =
        event.payload;
      const body = hasDivergences
        ? `Um recebimento com divergências foi registrado para o pedido ${orderReference} em ${location}.`
        : `Um recebimento foi registrado para o pedido ${orderReference} em ${location}.`;
      return template(
        `Recebimento registrado no pedido ${orderReference}`,
        `Olá, ${recipientName}!`,
        body,
        "Ver recebimento",
        link,
      );
    }
    case "RFQ_NEGOTIATION_UPDATED":
      return template(
        "Atualização na negociação de cotação no SupplyHub",
        "Olá!",
        `${event.payload.senderName} atualizou uma negociação de cotação.`,
        "Abrir negociação",
        event.payload.link,
      );
    case "SUPPLIER_DOCUMENT_EXPIRING": {
      const { documentType, validUntil } = event.payload;
      const expiresOn = validUntil.split("-").reverse().join("/");
      const text = `${DOCUMENT_TYPE_LABELS[documentType]} vence em ${expiresOn}. Envie a nova versão no SupplyHub para revisão manual.`;
      return {
        subject: "Documento do fornecedor próximo do vencimento",
        text,
        html: `<p>${escapeHtml(text)}</p>`,
      };
    }
    case "REQUISITION_APPROVED": {
      const { requesterName, approverName, requisitionTitle, link } =
        event.payload;
      return template(
        "Requisição de compra aprovada no SupplyHub",
        `Olá, ${requesterName}!`,
        `${approverName} aprovou a requisição "${requisitionTitle}". Você já pode convertê-la em cotação.`,
        "Abrir requisição",
        link,
      );
    }
    case "REQUISITION_REJECTED": {
      const { requesterName, approverName, requisitionTitle, reason, link } =
        event.payload;
      return template(
        "Requisição de compra rejeitada no SupplyHub",
        `Olá, ${requesterName}!`,
        `${approverName} rejeitou a requisição "${requisitionTitle}". Motivo: ${reason}`,
        "Revisar requisição",
        link,
      );
    }
  }
}
