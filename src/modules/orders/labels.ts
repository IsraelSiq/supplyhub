export const orderStatus = {
  PENDING_CONFIRMATION: "Aguardando confirmação",
  CONFIRMED: "Confirmado",
  INVOICED: "Faturado",
  SHIPPED: "Enviado",
  PARTIALLY_RECEIVED: "Recebido parcialmente",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
} as const;

export const orderAttachmentKindLabels = {
  INVOICE: "Nota fiscal",
  BOLETO: "Boleto",
  DELIVERY_PROOF: "Comprovante de entrega",
  DIVERGENCE_EVIDENCE: "Evidência de divergência",
  OTHER: "Outro documento",
} as const;

export const orderDivergenceReasonLabels = {
  SHORTAGE: "Falta",
  EXCESS: "Excesso",
  DAMAGED: "Avaria",
  WRONG_ITEM: "Item incorreto",
  QUALITY_ISSUE: "Problema de qualidade",
  OTHER: "Outro",
} as const;

export const orderDivergenceStatusLabels = {
  OPEN: "Aberta",
  RESOLVED: "Resolvida",
  WAIVED: "Dispensada",
} as const;
