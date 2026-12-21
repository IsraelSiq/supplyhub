import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id } from "./columns";
import { rfqInvites } from "./rfq";
import { privateStorageObjects } from "./storage";

export type NegotiatedTerms = {
  totalCents: number;
  deliveryDays: number;
  conditions: string;
};

export const rfqNegotiationEvents = pgTable(
  "rfq_negotiation_events",
  {
    id: id(),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => rfqInvites.id),
    actorOrganizationId: uuid("actor_organization_id").notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind")
      .$type<"MESSAGE" | "PROPOSAL" | "ACCEPTED" | "REJECTED">()
      .notNull(),
    message: text("message"),
    terms: jsonb("terms").$type<NegotiatedTerms>(),
    version: integer("version"),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    proposalId: uuid("proposal_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("rfq_negotiation_event_scope_uq").on(t.inviteId, t.id),
    unique("rfq_negotiation_version_uq").on(t.inviteId, t.version),
    unique("rfq_negotiation_decision_uq").on(t.proposalId),
    foreignKey({
      name: "rfq_negotiation_actor_org_fk",
      columns: [t.actorOrganizationId],
      foreignColumns: [organizations.id],
    }),
    foreignKey({
      name: "rfq_negotiation_decision_scope_fk",
      columns: [t.inviteId, t.proposalId],
      foreignColumns: [t.inviteId, t.id],
    }),
    index("rfq_negotiation_chronology_idx").on(t.inviteId, t.createdAt, t.id),
    check(
      "rfq_negotiation_event_shape",
      sql`(
        (${t.kind} = 'MESSAGE' AND ${t.message} IS NOT NULL AND ${t.terms} IS NULL
          AND ${t.version} IS NULL AND ${t.validUntil} IS NULL AND ${t.proposalId} IS NULL)
        OR (${t.kind} = 'PROPOSAL' AND ${t.message} IS NULL AND ${t.terms} IS NOT NULL
          AND ${t.version} IS NOT NULL AND ${t.version} > 0
          AND ${t.validUntil} IS NOT NULL AND ${t.validUntil} > ${t.createdAt} AND ${t.proposalId} IS NULL)
        OR (${t.kind} IN ('ACCEPTED', 'REJECTED') AND ${t.message} IS NULL AND ${t.terms} IS NULL
          AND ${t.version} IS NULL AND ${t.validUntil} IS NULL AND ${t.proposalId} IS NOT NULL)
      )`,
    ),
  ],
).enableRLS();

export const rfqNegotiationAttachments = pgTable(
  "rfq_negotiation_attachments",
  {
    objectId: uuid("object_id").primaryKey(),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => rfqInvites.id),
    eventId: uuid("event_id"),
  },
  (t) => [
    index("rfq_negotiation_attachments_invite_idx").on(t.inviteId),
    foreignKey({
      name: "rfq_negotiation_attachment_object_fk",
      columns: [t.objectId],
      foreignColumns: [privateStorageObjects.id],
    }),
    foreignKey({
      name: "rfq_negotiation_attachment_scope_fk",
      columns: [t.inviteId, t.eventId],
      foreignColumns: [rfqNegotiationEvents.inviteId, rfqNegotiationEvents.id],
    }),
  ],
).enableRLS();
