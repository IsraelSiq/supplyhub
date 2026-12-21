import type { RequisitionStatus, RequisitionUrgency } from "./input";

export const STATUS_LABELS: Record<RequisitionStatus, string> = {
  DRAFT: "Rascunho",
  PENDING_APPROVAL: "Aguardando aprovação",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  CONVERTED: "Convertida em cotação",
  CANCELLED: "Cancelada",
};

export const STATUS_BADGE_VARIANTS: Record<
  RequisitionStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  DRAFT: "secondary",
  PENDING_APPROVAL: "outline",
  APPROVED: "default",
  REJECTED: "destructive",
  CONVERTED: "default",
  CANCELLED: "secondary",
};

export const URGENCY_LABELS: Record<RequisitionUrgency, string> = {
  LOW: "Baixa",
  NORMAL: "Normal",
  HIGH: "Alta",
  URGENT: "Urgente",
};

export const EVENT_LABELS: Record<string, string> = {
  CREATED: "Requisição criada",
  UPDATED: "Requisição atualizada",
  SUBMITTED: "Enviada para aprovação",
  APPROVED: "Aprovada",
  REJECTED: "Rejeitada",
  CANCELLED: "Cancelada",
  CONVERTED_TO_RFQ: "Convertida em rascunho de cotação",
};
