import { z } from "zod";
import { BASE_UNITS } from "./units";
import {
  OFFER_AVAILABILITY_SOURCES,
  OFFER_AVAILABILITY_STATUSES,
} from "./availability";
import { DOCUMENT_TYPES } from "@/modules/compliance/restriction";

export const RESTRICTION_LEVELS = ["NONE", "RESTRICTED"] as const;
export const PRICE_MODES = ["PUBLIC_PRICE", "ON_QUOTE"] as const;
export const MAX_PG_INT32 = 2_147_483_647;

export const attributeFieldSchema = z
  .object({
    label: z.string().trim().min(1, "Label obrigatório").max(80),
    type: z.enum(["text", "number", "boolean", "select"]),
    required: z.boolean().optional(),
    options: z.array(z.string().trim().min(1)).optional(),
    unit: z.string().trim().max(24).optional(),
  })
  .superRefine((field, ctx) => {
    if (
      field.type === "select" &&
      (!field.options || field.options.length === 0)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Atributos do tipo 'select' precisam de pelo menos uma opção.",
      });
    }
  });

export const attributeSchemaValidator = z.record(
  z
    .string()
    .trim()
    .regex(
      /^[a-zA-Z][a-zA-Z0-9_]*$/,
      "Chave deve começar por letra e usar apenas letras, números e sublinhado",
    ),
  attributeFieldSchema,
);

export const createCategorySchema = z.object({
  segmentId: z.string().uuid("segmentId deve ser um UUID válido"),
  parentId: z
    .string()
    .uuid("parentId deve ser um UUID válido")
    .nullable()
    .optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug deve usar letras minúsculas, números e hífen",
    )
    .optional(),
  name: z
    .string()
    .trim()
    .min(2, "Nome deve ter ao menos 2 caracteres")
    .max(160),
  attributeSchema: attributeSchemaValidator.optional().default({}),
  restrictionLevel: z.enum(RESTRICTION_LEVELS).optional().default("NONE"),
  requiredBuyerDocTypes: z.array(z.enum(DOCUMENT_TYPES)).optional().default([]),
});

export const updateCategorySchema = z.object({
  parentId: z
    .string()
    .uuid("parentId deve ser um UUID válido")
    .nullable()
    .optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug deve usar letras minúsculas, números e hífen",
    )
    .optional(),
  name: z.string().trim().min(2).max(160).optional(),
  attributeSchema: attributeSchemaValidator.optional(),
  restrictionLevel: z.enum(RESTRICTION_LEVELS).optional(),
  requiredBuyerDocTypes: z.array(z.enum(DOCUMENT_TYPES)).optional(),
});

const productAttributeValueSchema = z.union([
  z.string().trim().max(240),
  z.number().finite(),
  z.boolean(),
]);

export const createProductSchema = z.object({
  categoryId: z.string().uuid("categoryId deve ser um UUID válido"),
  name: z
    .string()
    .trim()
    .min(2, "Nome deve ter ao menos 2 caracteres")
    .max(240),
  brand: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  gtinEan: z
    .string()
    .trim()
    .regex(/^\d{8,14}$/, "GTIN/EAN deve conter entre 8 e 14 dígitos numéricos")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  ncm: z
    .string()
    .trim()
    .regex(/^\d{8}$/, "NCM deve conter exatamente 8 dígitos")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  baseUnit: z.enum(BASE_UNITS).default("UN"),
  attributes: z
    .record(z.string().trim().min(1), productAttributeValueSchema)
    .optional()
    .default({}),
  restricted: z.boolean().optional().default(false),
  requiredBuyerDocTypes: z.array(z.enum(DOCUMENT_TYPES)).optional().default([]),
  aliases: z.array(z.string().trim().min(1).max(160)).optional().default([]),
});

export const updateProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(240).optional(),
  brand: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  gtinEan: z
    .string()
    .trim()
    .regex(/^\d{8,14}$/, "GTIN/EAN deve conter entre 8 e 14 dígitos numéricos")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  ncm: z
    .string()
    .trim()
    .regex(/^\d{8}$/, "NCM deve conter exatamente 8 dígitos")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  baseUnit: z.enum(BASE_UNITS).optional(),
  attributes: z
    .record(z.string().trim().min(1), productAttributeValueSchema)
    .optional(),
  restricted: z.boolean().optional(),
  requiredBuyerDocTypes: z.array(z.enum(DOCUMENT_TYPES)).optional(),
  aliases: z.array(z.string().trim().min(1).max(160)).optional(),
});

export const priceTierInputSchema = z
  .object({
    minQuantity: z
      .number()
      .int()
      .min(1, "Quantidade mínima deve ser >= 1")
      .max(MAX_PG_INT32, `Quantidade mínima deve ser <= ${MAX_PG_INT32}`),
    maxQuantity: z
      .number()
      .int()
      .min(1)
      .max(MAX_PG_INT32, `Quantidade máxima deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .default(null),
    unitPriceCents: z
      .number()
      .int()
      .min(0, "Preço em centavos não pode ser negativo")
      .max(MAX_PG_INT32, `Preço em centavos deve ser <= ${MAX_PG_INT32}`),
  })
  .superRefine((tier, ctx) => {
    if (tier.maxQuantity !== null && tier.maxQuantity < tier.minQuantity) {
      ctx.addIssue({
        code: "custom",
        path: ["maxQuantity"],
        message: "Quantidade máxima deve ser maior ou igual à mínima.",
      });
    }
  });

export const createOfferSchema = z
  .object({
    supplierOrganizationId: z
      .string()
      .uuid("supplierOrganizationId deve ser um UUID válido"),
    productId: z.string().uuid("productId deve ser um UUID válido"),
    sku: z.string().trim().max(64).nullable().optional(),
    priceMode: z.enum(PRICE_MODES).default("ON_QUOTE"),
    referencePriceCents: z
      .number()
      .int()
      .min(0)
      .max(MAX_PG_INT32, `Preço em centavos deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .optional(),
    packUnit: z.string().trim().min(1).max(32).default("UN"),
    packQuantity: z
      .number()
      .min(0.001, "packQuantity deve ser maior ou igual a 0,001")
      .default(1),
    minOrderQuantity: z
      .number()
      .int()
      .min(1, "Quantidade mínima deve ser >= 1")
      .max(MAX_PG_INT32, `Quantidade mínima deve ser <= ${MAX_PG_INT32}`)
      .default(1),
    isActive: z.boolean().optional().default(true),
    tiers: z.array(priceTierInputSchema).optional().default([]),
    availabilityStatus: z.enum(OFFER_AVAILABILITY_STATUSES).optional(),
    availabilityQuantity: z
      .number()
      .int("Quantidade de disponibilidade deve ser um número inteiro")
      .min(0, "Quantidade de disponibilidade não pode ser negativa")
      .max(MAX_PG_INT32, `Quantidade deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .optional(),
    availabilityNote: z.string().trim().max(280).nullable().optional(),
  })
  .superRefine((offer, ctx) => {
    if (
      offer.priceMode === "PUBLIC_PRICE" &&
      (offer.referencePriceCents === null ||
        offer.referencePriceCents === undefined) &&
      offer.tiers.length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["referencePriceCents"],
        message:
          "Ofertas PUBLIC_PRICE exigem preço de referência ou ao menos uma faixa de preço.",
      });
    }
    if (
      (offer.availabilityStatus === "AVAILABLE" ||
        offer.availabilityStatus === "LIMITED") &&
      offer.availabilityQuantity === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["availabilityQuantity"],
        message:
          "Quantidade deve ser maior que zero para disponibilidade AVAILABLE ou LIMITED.",
      });
    }
  });

export const updateOfferSchema = z
  .object({
    sku: z.string().trim().max(64).nullable().optional(),
    priceMode: z.enum(PRICE_MODES).optional(),
    referencePriceCents: z
      .number()
      .int()
      .min(0)
      .max(MAX_PG_INT32, `Preço em centavos deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .optional(),
    packUnit: z.string().trim().min(1).max(32).optional(),
    packQuantity: z
      .number()
      .min(0.001, "packQuantity deve ser maior ou igual a 0,001")
      .optional(),
    minOrderQuantity: z
      .number()
      .int()
      .min(1, "Quantidade mínima deve ser >= 1")
      .max(MAX_PG_INT32, `Quantidade mínima deve ser <= ${MAX_PG_INT32}`)
      .optional(),
    isActive: z.boolean().optional(),
    tiers: z.array(priceTierInputSchema).optional(),
    availabilityStatus: z.enum(OFFER_AVAILABILITY_STATUSES).optional(),
    availabilityQuantity: z
      .number()
      .int("Quantidade de disponibilidade deve ser um número inteiro")
      .min(0, "Quantidade de disponibilidade não pode ser negativa")
      .max(MAX_PG_INT32, `Quantidade deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .optional(),
    availabilityNote: z.string().trim().max(280).nullable().optional(),
  })
  .superRefine((offer, ctx) => {
    if (
      (offer.availabilityStatus === "AVAILABLE" ||
        offer.availabilityStatus === "LIMITED") &&
      offer.availabilityQuantity === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["availabilityQuantity"],
        message:
          "Quantidade deve ser maior que zero para disponibilidade AVAILABLE ou LIMITED.",
      });
    }
  });

export const updateOfferAvailabilitySchema = z
  .object({
    status: z.enum(OFFER_AVAILABILITY_STATUSES),
    quantity: z
      .number()
      .int("Quantidade de disponibilidade deve ser um número inteiro")
      .min(0, "Quantidade de disponibilidade não pode ser negativa")
      .max(MAX_PG_INT32, `Quantidade deve ser <= ${MAX_PG_INT32}`)
      .nullable()
      .optional(),
    source: z.enum(OFFER_AVAILABILITY_SOURCES).optional().default("MANUAL"),
    note: z.string().trim().max(280).nullable().optional(),
  })
  .superRefine((input, ctx) => {
    if (
      (input.status === "AVAILABLE" || input.status === "LIMITED") &&
      input.quantity === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message:
          "Quantidade deve ser maior que zero para disponibilidade AVAILABLE ou LIMITED.",
      });
    }
  });

export const csvImportBodySchema = z.object({
  supplierOrganizationId: z
    .string()
    .uuid("supplierOrganizationId deve ser um UUID válido"),
  csv: z.string().min(1, "Conteúdo CSV não pode estar vazio"),
  dryRun: z.boolean().optional().default(false),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type PriceTierInput = z.infer<typeof priceTierInputSchema>;
export type CreateOfferInput = z.infer<typeof createOfferSchema>;
export type UpdateOfferInput = z.infer<typeof updateOfferSchema>;
export type UpdateOfferAvailabilityInput = z.infer<
  typeof updateOfferAvailabilitySchema
>;
