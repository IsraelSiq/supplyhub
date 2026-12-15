import {
  boolean,
  char,
  index,
  pgTable,
  text,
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
    ...timestamps,
  },
  (t) => [
    uniqueIndex("organizations_cnpj_uq").on(t.cnpj),
    index("organizations_state_idx").on(t.state),
  ],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    phone: varchar("phone", { length: 20 }),
    platformRole: platformRole("platform_role").notNull().default("USER"),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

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
);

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
);
