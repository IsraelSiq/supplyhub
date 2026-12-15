import type { NotificationEvent, OutboxEventInput } from "./events";

export const inviteId = "77ba8a6e-c7ea-4b51-b03a-83dda29c25f1";
export const rfqId = "c46e1da1-6702-4b5e-ad8d-566af9069e85";
export const orgId = "86e575c3-2579-4398-91fd-105cffbc7948";

export const eventExamples = [
  {
    type: "RFQ_INVITE_SENT",
    payload: {
      supplierName: "VetSul",
      buyerName: "Pet Bem Estar",
      itemCount: 3,
      link: "https://supplyhub.example/r/sample",
    },
  },
  {
    type: "QUOTE_SUBMITTED",
    payload: {
      buyerName: "Pet Bem Estar",
      supplierName: "VetSul",
      rfqReference: "COT-42",
      link: "https://supplyhub.example/cotacoes/42",
    },
  },
  {
    type: "ORDER_CONFIRMED",
    payload: {
      recipientName: "VetSul",
      orderReference: "PED-42",
      link: "https://supplyhub.example/pedidos/42",
    },
  },
] as const satisfies readonly NotificationEvent[];

const { itemCount, supplierName, buyerName } = eventExamples[0].payload;
export const inviteEmail: OutboxEventInput = {
  type: "RFQ_INVITE_SENT",
  aggregateId: rfqId,
  aggregateType: "rfq",
  channel: "EMAIL",
  recipientEmail: "vet@example.com",
  payload: { inviteId, itemCount, supplierName, buyerName },
};
