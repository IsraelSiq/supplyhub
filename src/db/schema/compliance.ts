import {
  date,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id, timestamps } from "./columns";
import { documentStatus, documentType } from "./enums";

// Phase 1 only models the table; upload and verification ship in Phase 2.
export const organizationDocuments = pgTable(
  "organization_documents",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: documentType("type").notNull(),
    number: text("number"),
    fileKey: text("file_key"),
    status: documentStatus("status").notNull().default("PENDING"),
    validUntil: date("valid_until"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [index("organization_documents_org_idx").on(t.organizationId, t.type)],
);
