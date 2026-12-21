import { z } from "zod";
import {
  lgpdRequestScope,
  lgpdRequestStatus,
  lgpdRequestType,
} from "@/db/schema";

export type LgpdRequestType = (typeof lgpdRequestType.enumValues)[number];
export type LgpdRequestScope = (typeof lgpdRequestScope.enumValues)[number];
export type LgpdRequestStatus = (typeof lgpdRequestStatus.enumValues)[number];

export const createLgpdRequestSchema = z.object({
  type: z.enum(lgpdRequestType.enumValues),
  scope: z.enum(lgpdRequestScope.enumValues).default("USER"),
  reason: z
    .string()
    .trim()
    .max(1000, "A justificativa deve ter no máximo 1000 caracteres.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export type CreateLgpdRequestInput = z.infer<typeof createLgpdRequestSchema>;

export const anonymizeConfirmSchema = z.object({
  confirm: z.literal(true, {
    message:
      "Confirme explicitamente que deseja executar a anonimização irreversível.",
  }),
});

export const updateLgpdRequestSchema = z.object({
  status: z.enum(["IN_PROGRESS", "COMPLETED", "REJECTED"]),
  resolutionNote: z
    .string()
    .trim()
    .min(3, "Informe uma nota de resolução com pelo menos 3 caracteres.")
    .max(1000, "A nota de resolução deve ter no máximo 1000 caracteres."),
});

export type UpdateLgpdRequestInput = z.infer<typeof updateLgpdRequestSchema>;

export const uuidSchema = z.string().uuid("Identificador inválido.");
