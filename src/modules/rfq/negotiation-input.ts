import { z } from "zod";

export const defaultProposalHours = 72;

export const negotiationInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("MESSAGE"),
    message: z.string().trim().min(1).max(4000),
  }),
  z.object({
    kind: z.literal("PROPOSAL"),
    terms: z.object({
      totalCents: z.number().int().min(1).max(2_147_483_647),
      deliveryDays: z.number().int().min(0).max(3650),
      conditions: z.string().trim().min(1).max(4000),
    }),
    validityHours: z
      .number()
      .int()
      .min(1)
      .max(720)
      .default(defaultProposalHours),
  }),
  z.object({
    kind: z.enum(["ACCEPTED", "REJECTED"]),
    proposalId: z.uuid(),
  }),
]);

export type NegotiationInput = z.infer<typeof negotiationInput>;
