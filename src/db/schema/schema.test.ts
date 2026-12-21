import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "./index";

const tables = (Object.values(schema) as unknown[]).filter(
  (v: unknown): v is PgTable => is(v, PgTable),
);
const byName = new Map(
  tables.map((t) => [getTableConfig(t).name, getTableConfig(t)]),
);

describe("database schema", () => {
  it("covers every domain of the blueprint", () => {
    for (const name of [
      "organizations",
      "users",
      "memberships",
      "organization_documents",
      "supplier_coverage_areas",
      "supplier_public_profiles",
      "segments",
      "categories",
      "canonical_products",
      "product_aliases",
      "product_media",
      "product_price_snapshots",
      "supplier_offers",
      "supplier_offer_price_tiers",
      "rfqs",
      "rfq_items",
      "rfq_invites",
      "purchase_requisitions",
      "purchase_requisition_items",
      "purchase_requisition_events",
      "quotes",
      "quote_items",
      "quote_item_discount_tiers",
      "quote_payment_terms",
      "purchase_orders",
      "purchase_order_items",
      "purchase_order_events",
      "purchase_order_attachments",
      "purchase_order_receipts",
      "purchase_order_receipt_items",
      "purchase_order_divergences",
      "outbox_events",
      "audit_logs",
      "lgpd_requests",
      "private_storage_objects",
      "ai_suggestions",
      "ai_suggestion_events",
      "catalog_import_mappings",
      "ingestion_jobs",
      "ingestion_job_items",
    ]) {
      expect(byName.has(name), name).toBe(true);
    }
  });

  it("models venda restrita on categories and products", () => {
    const columns = (table: string) =>
      byName.get(table)!.columns.map((c) => c.name);
    expect(columns("categories")).toEqual(
      expect.arrayContaining(["restriction_level", "required_buyer_doc_types"]),
    );
    expect(columns("canonical_products")).toEqual(
      expect.arrayContaining(["restricted", "required_buyer_doc_types"]),
    );
  });

  it("stores only the hash of magic-link tokens", () => {
    const columns = byName.get("rfq_invites")!.columns.map((c) => c.name);
    expect(columns).toContain("magic_token_hash");
    expect(columns).not.toContain("magic_token");
  });
});
