import { pgEnum } from "drizzle-orm/pg-core";

export const organizationStatus = pgEnum("organization_status", [
  "PENDING",
  "ACTIVE",
  "SUSPENDED",
]);

export const membershipRole = pgEnum("membership_role", [
  "OWNER",
  "ADMIN",
  "BUYER_AGENT",
  "SALES_AGENT",
  "VIEWER",
]);

export const platformRole = pgEnum("platform_role", ["USER", "PLATFORM_ADMIN"]);

export const coverageAreaType = pgEnum("coverage_area_type", [
  "BRASIL",
  "STATE",
  "CITY",
  "CEP_RANGE",
]);

export const documentType = pgEnum("document_type", [
  "CRMV",
  "CRF",
  "ANVISA_AFE",
  "MAPA",
  "ALVARA",
  "OTHER",
]);

export const documentStatus = pgEnum("document_status", [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
]);

export const supplierPublicProfileReviewStatus = pgEnum(
  "supplier_public_profile_review_status",
  ["PENDING", "APPROVED", "REJECTED"],
);

export const restrictionLevel = pgEnum("restriction_level", [
  "NONE",
  "RESTRICTED",
]);

export const baseUnit = pgEnum("base_unit", ["UN", "ML", "G", "KG", "M"]);

export const priceMode = pgEnum("price_mode", ["PUBLIC_PRICE", "ON_QUOTE"]);

export const offerAvailabilityStatus = pgEnum("offer_availability_status", [
  "AVAILABLE",
  "LIMITED",
  "UNAVAILABLE",
  "UNKNOWN",
]);

export const offerAvailabilitySource = pgEnum("offer_availability_source", [
  "MANUAL",
  "CSV_IMPORT",
  "XLSX_IMPORT",
  "API",
]);

export const rfqMode = pgEnum("rfq_mode", ["TARGETED", "BROADCAST"]);

export const rfqStatus = pgEnum("rfq_status", [
  "DRAFT",
  "OPEN",
  "CLOSED",
  "CANCELLED",
  "EXPIRED",
]);

export const rfqInviteStatus = pgEnum("rfq_invite_status", [
  "PENDING",
  "VIEWED",
  "RESPONDED",
  "DECLINED",
  "EXPIRED",
  "REVOKED",
]);

export const quoteStatus = pgEnum("quote_status", [
  "DRAFT",
  "SUBMITTED",
  "WITHDRAWN",
  "ACCEPTED",
  "REJECTED",
]);

export const freightType = pgEnum("freight_type", ["CIF", "FIXED", "FOB"]);

export const itemAvailability = pgEnum("item_availability", [
  "AVAILABLE",
  "EQUIVALENT",
  "UNAVAILABLE",
]);

export const paymentMethod = pgEnum("payment_method", [
  "PIX",
  "BOLETO_A_VISTA",
  "BOLETO_FATURADO",
  "PARCELADO_B2B",
  "CARTAO_B2B",
  "TRANSFERENCIA",
]);

export const purchaseOrderStatus = pgEnum("purchase_order_status", [
  "PENDING_CONFIRMATION",
  "CONFIRMED",
  "INVOICED",
  "SHIPPED",
  "PARTIALLY_RECEIVED",
  "DELIVERED",
  "CANCELLED",
]);

export const purchaseOrderAttachmentKind = pgEnum(
  "purchase_order_attachment_kind",
  ["INVOICE", "BOLETO", "DELIVERY_PROOF", "DIVERGENCE_EVIDENCE", "OTHER"],
);

export const purchaseOrderDivergenceReason = pgEnum(
  "purchase_order_divergence_reason",
  ["SHORTAGE", "EXCESS", "DAMAGED", "WRONG_ITEM", "QUALITY_ISSUE", "OTHER"],
);

export const purchaseOrderDivergenceStatus = pgEnum(
  "purchase_order_divergence_status",
  ["OPEN", "RESOLVED", "WAIVED"],
);

export const notificationChannel = pgEnum("notification_channel", [
  "EMAIL",
  "WHATSAPP_LINK",
  "IN_APP",
]);

export const outboxStatus = pgEnum("outbox_status", [
  "PENDING",
  "PROCESSING",
  "SENT",
  "FAILED",
]);

export const auditOutcome = pgEnum("audit_outcome", [
  "SUCCESS",
  "FAILURE",
  "DENIED",
]);

export const auditSource = pgEnum("audit_source", [
  "API",
  "ADMIN",
  "AUTH",
  "SYSTEM",
  "MAGIC_LINK",
  "WORKER",
]);

export const lgpdRequestType = pgEnum("lgpd_request_type", [
  "ACCESS",
  "EXPORT",
  "CORRECTION",
  "ANONYMIZATION",
]);

export const lgpdRequestScope = pgEnum("lgpd_request_scope", [
  "USER",
  "ORGANIZATION",
]);

export const lgpdRequestStatus = pgEnum("lgpd_request_status", [
  "OPEN",
  "IN_PROGRESS",
  "COMPLETED",
  "REJECTED",
]);

export const productMediaScope = pgEnum("product_media_scope", [
  "GLOBAL",
  "TENANT",
]);

export const productMediaSourceType = pgEnum("product_media_source_type", [
  "UPLOAD",
  "AUTHORIZED_URL",
]);

export const productMediaReviewStatus = pgEnum("product_media_review_status", [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "REMOVED",
]);

export const purchaseRequisitionStatus = pgEnum("purchase_requisition_status", [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "CONVERTED",
  "CANCELLED",
]);

export const purchaseRequisitionUrgency = pgEnum(
  "purchase_requisition_urgency",
  ["LOW", "NORMAL", "HIGH", "URGENT"],
);

export const purchaseRequisitionEventType = pgEnum(
  "purchase_requisition_event_type",
  [
    "CREATED",
    "UPDATED",
    "SUBMITTED",
    "APPROVED",
    "REJECTED",
    "CANCELLED",
    "CONVERTED_TO_RFQ",
  ],
);
export const priceSnapshotSource = pgEnum("price_snapshot_source", [
  "PUBLIC_OFFER",
  "OWN_QUOTE",
  "PURCHASED_ORDER",
]);

export const priceSnapshotVisibility = pgEnum("price_snapshot_visibility", [
  "PUBLIC",
  "TENANT_PRIVATE",
]);
export const aiSuggestionOrigin = pgEnum("ai_suggestion_origin", [
  "AI_GENERATED",
  "RULE_BASED",
  "HYBRID",
]);

export const aiSuggestionDomain = pgEnum("ai_suggestion_domain", [
  "CATALOG_DESCRIPTION",
  "CATALOG_ALIAS",
  "CATEGORY_CLASSIFICATION",
  "RFQ_DRAFT",
  "REQUISITION_DRAFT",
  "SUPPLIER_PROFILE_COPY",
  "COMMERCIAL_ACTION",
]);

export const aiConfidenceBand = pgEnum("ai_confidence_band", [
  "HIGH",
  "MEDIUM",
  "LOW",
  "NONE",
]);

export const aiReviewStatus = pgEnum("ai_review_status", [
  "PENDING_REVIEW",
  "LOW_CONFIDENCE",
  "PROVIDER_UNAVAILABLE",
  "APPROVED",
  "REJECTED",
  "APPLIED",
  "EXPIRED",
]);

export const aiSuggestionEventType = pgEnum("ai_suggestion_event_type", [
  "GENERATED",
  "PROVIDER_FAILED",
  "FLAGGED_LOW_CONFIDENCE",
  "APPROVED",
  "REJECTED",
  "APPLIED",
  "APPLY_DENIED",
  "EXPIRED",
]);

export const ingestionSourceType = pgEnum("ingestion_source_type", [
  "CSV",
  "XLSX",
]);

export const ingestionJobStatus = pgEnum("ingestion_job_status", [
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "PARTIAL_FAILURE",
  "FAILED",
  "CANCELLED",
]);

export const ingestionJobStage = pgEnum("ingestion_job_stage", [
  "COLLECTING",
  "EXTRACTING",
  "NORMALIZING",
  "VALIDATING",
  "DEDUPLICATING",
  "ENRICHING",
  "PUBLISHING",
  "COMPLETED",
  "FAILED",
]);

export const ingestionItemStatus = pgEnum("ingestion_item_status", [
  "PENDING",
  "VALID",
  "PUBLISHED",
  "DUPLICATE",
  "SKIPPED",
  "ERROR",
]);
