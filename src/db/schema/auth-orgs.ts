import {
  boolean,
  char,
  index,
  integer,
  pgSchema,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { id, timestamps } from "./columns";
import {
  coverageAreaType,
  membershipRole,
  organizationStatus,
  platformRole,
  supplierPublicProfileReviewStatus,
} from "./enums";

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    legalName: text("legal_name").notNull(),
    tradeName: text("trade_name"),
    cnpj: char("cnpj", { length: 14 }).notNull(),
    isBuyer: boolean("is_buyer").notNull().default(false),
    isSupplier: boolean("is_supplier").notNull().default(false),
    status: organizationStatus("status").notNull().default("PENDING"),
    email: text("email"),
    phone: varchar("phone", { length: 20 }),
    whatsapp: varchar("whatsapp", { length: 20 }),
    cep: char("cep", { length: 8 }),
    state: char("state", { length: 2 }),
    city: text("city"),
    addressLine: text("address_line"),
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("organizations_cnpj_uq").on(t.cnpj),
    index("organizations_state_idx").on(t.state),
  ],
).enableRLS();

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: varchar("phone", { length: 20 }),
    platformRole: platformRole("platform_role").notNull().default("USER"),
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
).enableRLS();

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: membershipRole("role").notNull().default("VIEWER"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("memberships_org_user_uq").on(t.organizationId, t.userId),
    index("memberships_user_idx").on(t.userId),
  ],
).enableRLS();

export const supplierPublicProfiles = pgTable(
  "supplier_public_profiles",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 120 }).notNull(),
    displayName: varchar("display_name", { length: 200 }).notNull(),
    headline: varchar("headline", { length: 160 }),
    description: text("description"),
    website: text("website"),
    contactEmail: text("contact_email"),
    contactPhone: varchar("contact_phone", { length: 20 }),
    contactWhatsapp: varchar("contact_whatsapp", { length: 20 }),
    showContactEmail: boolean("show_contact_email").notNull().default(false),
    showContactPhone: boolean("show_contact_phone").notNull().default(false),
    showContactWhatsapp: boolean("show_contact_whatsapp")
      .notNull()
      .default(false),
    showCoverage: boolean("show_coverage").notNull().default(true),
    showOffers: boolean("show_offers").notNull().default(true),
    published: boolean("published").notNull().default(false),
    indexingAllowed: boolean("indexing_allowed").notNull().default(false),
    reviewStatus: supplierPublicProfileReviewStatus("review_status")
      .notNull()
      .default("PENDING"),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("supplier_public_profiles_org_uq").on(t.organizationId),
    uniqueIndex("supplier_public_profiles_slug_uq").on(t.slug),
    index("supplier_public_profiles_review_idx").on(
      t.reviewStatus,
      t.published,
    ),
  ],
).enableRLS();

export const supplierCoverageAreas = pgTable(
  "supplier_coverage_areas",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: coverageAreaType("type").notNull(),
    state: char("state", { length: 2 }),
    city: text("city"),
    cepStart: char("cep_start", { length: 8 }),
    cepEnd: char("cep_end", { length: 8 }),
    ...timestamps,
  },
  (t) => [
    index("supplier_coverage_areas_org_idx").on(t.organizationId),
    index("supplier_coverage_areas_state_idx").on(t.type, t.state),
  ],
).enableRLS();

export const organizationAddresses = pgTable(
  "organization_addresses",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    cep: char("cep", { length: 8 }).notNull(),
    state: char("state", { length: 2 }).notNull(),
    city: text("city").notNull(),
    addressLine: text("address_line").notNull(),
    ...timestamps,
  },
  (t) => [index("organization_addresses_org_idx").on(t.organizationId)],
).enableRLS();

export const authSchema = pgSchema("supplyhub_auth");

export const authCredentials = authSchema
  .table("auth_credentials", {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    passwordHash: text("password_hash").notNull(),
  })
  .enableRLS();

export const authSessions = authSchema
  .table(
    "auth_sessions",
    {
      tokenHash: char("token_hash", { length: 64 }).primaryKey(),
      membershipId: uuid("membership_id")
        .notNull()
        .references(() => memberships.id, { onDelete: "cascade" }),
      expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
      revokedAt: timestamp("revoked_at", { withTimezone: true }),
      revokedReason: varchar("revoked_reason", { length: 40 }),
    },
    (t) => [index("auth_sessions_expires_at_idx").on(t.expiresAt)],
  )
  .enableRLS();

export const authLoginAttempts = authSchema
  .table(
    "auth_login_attempts",
    {
      email: text("email").primaryKey(),
      attempts: integer("attempts").notNull(),
      resetsAt: timestamp("resets_at", { withTimezone: true }).notNull(),
    },
    (t) => [index("auth_login_attempts_resets_at_idx").on(t.resetsAt)],
  )
  .enableRLS();

export const routeRateLimitBuckets = authSchema
  .table(
    "route_rate_limit_buckets",
    {
      key: varchar("key", { length: 64 }).primaryKey(),
      attempts: integer("attempts").notNull(),
      resetsAt: timestamp("resets_at", { withTimezone: true }).notNull(),
    },
    (t) => [index("route_rate_limit_buckets_resets_at_idx").on(t.resetsAt)],
  )
  .enableRLS();
