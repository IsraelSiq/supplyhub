import {
  index,
  integer,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { ScanStatus, StorageMime } from "@/modules/storage/service";
import { organizations } from "./auth-orgs";
import { id } from "./columns";

export const privateStorageObjects = pgTable(
  "private_storage_objects",
  {
    id: id(),
    key: uuid("object_key").notNull().unique(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    mime: varchar("mime", { length: 120 }).$type<StorageMime>().notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
    scanStatus: varchar("scan_status", { length: 8 })
      .$type<ScanStatus>()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("private_storage_objects_owner_idx").on(
      t.organizationId,
      t.entityType,
      t.entityId,
    ),
    index("private_storage_objects_retention_idx").on(t.retainUntil),
  ],
).enableRLS();
