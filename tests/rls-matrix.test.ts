import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as verifyMagic } from "@/app/api/notifications/magic-links/verify/route";
import { getDb } from "@/db";
import { routeRateLimitBuckets } from "@/db/schema";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  generateMagicToken,
  hashMagicToken,
} from "@/modules/notifications/magic-tokens";
import { RATE_LIMIT_POLICIES } from "@/modules/platform/rate-limit";
import { resetRateLimitsForTests } from "@/modules/platform/rate-limit-store";
import { createTestDatabase, managementUrl, request } from "./support/postgres";

const publicMatrix = {
  organizations: { update: "legal_name" },
  users: {},
  memberships: {},
  organization_addresses: { delete: true },
  supplier_coverage_areas: { delete: true },
  supplier_public_profiles: { update: "slug" },
  organization_documents: {},
  private_storage_objects: {},
  lgpd_requests: {},
  product_media: { update: "alt_text", delete: true },
  product_price_snapshots: {},
  supplier_offers: { update: "sku", delete: true },
  supplier_offer_price_tiers: { delete: true },
  supplier_offer_availability_history: {},
  catalog_import_mappings: { update: "name", delete: true },
  ingestion_jobs: { update: "stage" },
  ingestion_job_items: { update: "status" },
  rfqs: {},
  rfq_items: {},
  rfq_invites: {},
  purchase_requisitions: {},
  purchase_requisition_items: {},
  purchase_requisition_events: {},
  quotes: {},
  quote_items: {},
  quote_item_discount_tiers: {},
  quote_payment_terms: {},
  purchase_orders: {},
  purchase_order_items: {},
  purchase_order_events: {},
  purchase_order_receipts: {},
  purchase_order_receipt_items: {},
  purchase_order_divergences: {},
  purchase_order_fiscal_documents: {},
  purchase_order_fiscal_decisions: {},
  ai_suggestions: {},
  ai_suggestion_events: {},
} satisfies Record<string, { update?: string; delete?: boolean }>;

const catalogs = [
  "canonical_products",
  "segments",
  "categories",
  "product_aliases",
] as const;
const negotiationTables = [
  "purchase_order_attachments",
  "rfq_negotiation_attachments",
  "rfq_negotiation_events",
] as const;
const serverOnly = [
  ["public", "audit_logs", "id"],
  ["public", "outbox_events", "id"],
  ["supplyhub_auth", "auth_credentials", "user_id"],
  ["supplyhub_auth", "auth_login_attempts", "email"],
  ["supplyhub_auth", "auth_sessions", "token_hash"],
  ["supplyhub_auth", "route_rate_limit_buckets", "key"],
] as const;

const permissionDenied = { cause: { code: "42501" } };
const profiles = ["ADMIN", "BUYER", "SUPPLIER", "VIEWER", "SUSPENDED"] as const;
const roles = {
  ADMIN: "ADMIN",
  BUYER: "BUYER_AGENT",
  SUPPLIER: "SALES_AGENT",
  VIEWER: "VIEWER",
  SUSPENDED: "OWNER",
} as const;

type Fixture = {
  identity: TenantIdentity;
  ids: Record<keyof typeof publicMatrix, string>;
  token: string;
};

async function inTenant<T>(
  identity: TenantIdentity | undefined,
  callback: (tx: Transaction) => Promise<T>,
) {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE supplyhub_tenant`);
    if (identity) {
      await tx.execute(sql`SELECT set_config('supplyhub.organization_id', ${identity.organizationId}, true),
        set_config('supplyhub.user_id', ${identity.userId}, true)`);
    }
    return callback(tx);
  });
}

describe.skipIf(!managementUrl)("PostgreSQL isolation matrix", () => {
  let drop: (() => Promise<void>) | undefined;
  const fixtures = {} as Record<(typeof profiles)[number], Fixture>;
  const productId = randomUUID();
  const tables = Object.entries<{ update?: string; delete?: boolean }>(
    publicMatrix,
  ) as [keyof typeof publicMatrix, { update?: string; delete?: boolean }][];

  beforeAll(async () => {
    drop = await createTestDatabase("supplyhub_rls");
    const db = getDb();
    const segment = randomUUID();
    const category = randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO segments (id, slug, name) VALUES (${segment}, 'matrix', 'Matrix')`,
      );
      await tx.execute(
        sql`INSERT INTO categories (id, segment_id, slug, name) VALUES (${category}, ${segment}, 'matrix', 'Matrix')`,
      );
      await tx.execute(
        sql`INSERT INTO canonical_products (id, category_id, name) VALUES (${productId}, ${category}, 'Matrix')`,
      );
      await tx.execute(
        sql`INSERT INTO product_aliases (product_id, alias) VALUES (${productId}, 'Matrix alias')`,
      );
    });
    for (const [index, profile] of profiles.entries()) {
      const ids = Object.fromEntries(
        tables.map(([table]) => [table, randomUUID()]),
      ) as Fixture["ids"];
      const org = ids.organizations;
      const user = ids.users;
      const token = generateMagicToken();
      fixtures[profile] = {
        identity: { organizationId: org, userId: user },
        ids,
        token,
      };
      await db.transaction(async (tx) => {
        await tx.execute(sql`INSERT INTO organizations (id, legal_name, cnpj, is_buyer, is_supplier, status)
          VALUES (${org}, ${profile}, ${String(index).padStart(14, "0")}, ${profile !== "SUPPLIER"}, ${profile !== "BUYER"},
            ${profile === "SUSPENDED" ? "SUSPENDED" : "ACTIVE"})`);
        await tx.execute(
          sql`INSERT INTO users (id, email, name) VALUES (${user}, ${profile + "@example.test"}, ${profile})`,
        );
        await tx.execute(sql`INSERT INTO memberships (id, organization_id, user_id, role)
          VALUES (${ids.memberships}, ${org}, ${user}, ${roles[profile]})`);
        await tx.execute(sql`INSERT INTO organization_addresses (id, organization_id, label, cep, state, city, address_line)
          VALUES (${ids.organization_addresses}, ${org}, 'Main', '01001000', 'SP', 'São Paulo', 'Main')`);
        await tx.execute(sql`INSERT INTO supplier_coverage_areas (id, organization_id, type)
          VALUES (${ids.supplier_coverage_areas}, ${org}, 'BRASIL')`);
        await tx.execute(sql`INSERT INTO supplier_public_profiles (id, organization_id, slug, display_name)
          VALUES (${ids.supplier_public_profiles}, ${org}, ${profile.toLowerCase() + "-matrix"}, ${profile})`);
        await tx.execute(sql`INSERT INTO organization_documents (id, organization_id, type, file_key)
          VALUES (${ids.organization_documents}, ${org}, 'OTHER', 'private')`);
        await tx.execute(sql`INSERT INTO private_storage_objects (id, organization_id, object_key, entity_type, entity_id, mime, size_bytes, sha256, retain_until, scan_status)
          VALUES (${ids.private_storage_objects}, ${org}, ${randomUUID()}, 'document', ${ids.organization_documents}, 'application/pdf', 1, repeat('a', 64), now(), 'clean')`);
        await tx.execute(sql`INSERT INTO lgpd_requests (id, organization_id, requester_user_id, subject_user_id, type, due_at)
          VALUES (${ids.lgpd_requests}, ${org}, ${user}, ${user}, 'ACCESS', now())`);
        await tx.execute(sql`INSERT INTO product_media (id, product_id, organization_id, scope, source_type, external_url, mime, sort_order, alt_text, provenance, license, review_status, created_by_user_id)
          VALUES (${ids.product_media}, ${productId}, ${org}, 'TENANT', 'AUTHORIZED_URL', 'https://cdn.supplyhub.com.br/matrix.png', 'image/png', 0, 'Matrix photo', 'Catalogo proprio', 'Acervo proprio', 'PENDING', ${user})`);
        await tx.execute(sql`INSERT INTO product_price_snapshots (id, product_id, owner_organization_id, supplier_organization_id, source, visibility, unit_price_cents, normalized_unit_price_cents, base_unit, pack_unit, pack_quantity, quantity, retain_until)
          VALUES (${ids.product_price_snapshots}, ${productId}, ${org}, ${org}, 'OWN_QUOTE', 'TENANT_PRIVATE', 1000, '10.0000', 'UN', 'CX', '100', '5', now() + interval '365 days')`);
        await tx.execute(sql`INSERT INTO supplier_offers (id, supplier_organization_id, product_id)
          VALUES (${ids.supplier_offers}, ${org}, ${productId})`);
        await tx.execute(sql`INSERT INTO supplier_offer_price_tiers (id, offer_id, min_quantity, unit_price_cents)
          VALUES (${ids.supplier_offer_price_tiers}, ${ids.supplier_offers}, 1, 100)`);
        await tx.execute(sql`INSERT INTO supplier_offer_availability_history (id, offer_id, supplier_organization_id, actor_user_id, status, source)
          VALUES (${ids.supplier_offer_availability_history}, ${ids.supplier_offers}, ${org}, ${user}, 'AVAILABLE', 'MANUAL')`);
        await tx.execute(sql`INSERT INTO catalog_import_mappings (id, supplier_organization_id, name, source_type, column_map)
          VALUES (${ids.catalog_import_mappings}, ${org}, 'Padrao', 'XLSX', '{"sku":"sku"}'::jsonb)`);
        await tx.execute(sql`INSERT INTO ingestion_jobs (id, supplier_organization_id, source_type, source_filename, source_sha256, idempotency_key, correlation_id)
          VALUES (${ids.ingestion_jobs}, ${org}, 'XLSX', 'catalogo.xlsx', ${"0".repeat(64)}, ${`idem-${org}`}, ${`corr-${org}`})`);
        await tx.execute(sql`INSERT INTO ingestion_job_items (id, job_id, supplier_organization_id, row_number, status, raw_data)
          VALUES (${ids.ingestion_job_items}, ${ids.ingestion_jobs}, ${org}, 2, 'PENDING', '{}'::jsonb)`);
        await tx.execute(sql`INSERT INTO rfqs (id, buyer_organization_id, delivery_cep, status, deadline_at)
          VALUES (${ids.rfqs}, ${org}, '01001000', 'OPEN', now() + interval '1 day')`);
        await tx.execute(sql`INSERT INTO rfq_items (id, rfq_id, description, quantity)
          VALUES (${ids.rfq_items}, ${ids.rfqs}, 'Item', 1)`);
        await tx.execute(sql`INSERT INTO rfq_invites (id, rfq_id, supplier_organization_id, magic_token_hash, token_expires_at)
          VALUES (${ids.rfq_invites}, ${ids.rfqs}, ${org}, ${hashMagicToken(token)}, now() + interval '1 day')`);
        await tx.execute(sql`INSERT INTO purchase_requisitions (id, organization_id, requester_user_id, title, justification)
          VALUES (${ids.purchase_requisitions}, ${org}, ${user}, 'Req', 'Need items')`);
        await tx.execute(sql`INSERT INTO purchase_requisition_items (id, requisition_id, description, quantity)
          VALUES (${ids.purchase_requisition_items}, ${ids.purchase_requisitions}, 'Item', 1)`);
        await tx.execute(sql`INSERT INTO purchase_requisition_events (id, requisition_id, organization_id, actor_user_id, event_type, to_status)
          VALUES (${ids.purchase_requisition_events}, ${ids.purchase_requisitions}, ${org}, ${user}, 'CREATED', 'DRAFT')`);
        await tx.execute(sql`INSERT INTO quotes (id, rfq_id, invite_id, supplier_organization_id, status)
          VALUES (${ids.quotes}, ${ids.rfqs}, ${ids.rfq_invites}, ${org}, 'SUBMITTED')`);
        await tx.execute(sql`INSERT INTO quote_items (id, quote_id, rfq_item_id, availability)
          VALUES (${ids.quote_items}, ${ids.quotes}, ${ids.rfq_items}, 'AVAILABLE')`);
        await tx.execute(sql`INSERT INTO quote_item_discount_tiers (id, quote_item_id, min_quantity, unit_price_cents)
          VALUES (${ids.quote_item_discount_tiers}, ${ids.quote_items}, 2, 100)`);
        await tx.execute(sql`INSERT INTO quote_payment_terms (id, quote_id, method)
          VALUES (${ids.quote_payment_terms}, ${ids.quotes}, 'PIX')`);
        await tx.execute(sql`INSERT INTO purchase_orders (id, rfq_id, quote_id, buyer_organization_id, supplier_organization_id, terms_snapshot, subtotal_cents, total_cents)
          VALUES (${ids.purchase_orders}, ${ids.rfqs}, ${ids.quotes}, ${org}, ${org}, '{}', 100, 100)`);
        await tx.execute(sql`INSERT INTO purchase_order_items (id, purchase_order_id, description_snapshot, quantity, pack_unit, pack_quantity, unit_price_cents, total_cents)
          VALUES (${ids.purchase_order_items}, ${ids.purchase_orders}, 'Item', 1, 'UN', 1, 100, 100)`);
        await tx.execute(sql`INSERT INTO purchase_order_events (id, purchase_order_id, actor_organization_id, actor_user_id, to_status)
          VALUES (${ids.purchase_order_events}, ${ids.purchase_orders}, ${org}, ${user}, 'PENDING_CONFIRMATION')`);
        await tx.execute(sql`INSERT INTO purchase_order_receipts (id, purchase_order_id, buyer_organization_id, recorded_by_user_id, received_at, location, idempotency_key)
          VALUES (${ids.purchase_order_receipts}, ${ids.purchase_orders}, ${org}, ${user}, now(), 'Doca 1', 'rls-seed')`);
        await tx.execute(sql`INSERT INTO purchase_order_receipt_items (id, receipt_id, purchase_order_item_id, accepted_quantity, rejected_quantity)
          VALUES (${ids.purchase_order_receipt_items}, ${ids.purchase_order_receipts}, ${ids.purchase_order_items}, 1, 0)`);
        await tx.execute(sql`INSERT INTO purchase_order_divergences (id, purchase_order_id, receipt_id, purchase_order_item_id, reported_by_organization_id, reported_by_user_id, reason, quantity, description)
          VALUES (${ids.purchase_order_divergences}, ${ids.purchase_orders}, ${ids.purchase_order_receipts}, ${ids.purchase_order_items}, ${org}, ${user}, 'DAMAGED', 1, 'Avaria')`);
        const fiscalObjectId = randomUUID();
        await tx.execute(sql`INSERT INTO private_storage_objects (id, organization_id, object_key, entity_type, entity_id, mime, size_bytes, sha256, retain_until, scan_status)
          VALUES (${fiscalObjectId}, ${org}, ${randomUUID()}, 'purchase_order_fiscal', ${ids.purchase_orders}, 'application/xml', 1, repeat('b', 64), now(), 'CLEAN')`);
        await tx.execute(sql`INSERT INTO purchase_order_fiscal_documents (id, purchase_order_id, object_id, reference, source, uploaded_by_organization_id, uploaded_by_user_id, fields)
          VALUES (${ids.purchase_order_fiscal_documents}, ${ids.purchase_orders}, ${fiscalObjectId}, 'NF-1', 'NFE_XML', ${org}, ${user}, '{}')`);
        await tx.execute(sql`INSERT INTO purchase_order_fiscal_decisions (id, purchase_order_id, actor_organization_id, actor_user_id, revision, decision, reason, comparison, document_ids, receipt_ids)
          VALUES (${ids.purchase_order_fiscal_decisions}, ${ids.purchase_orders}, ${org}, ${user}, repeat('c', 64), 'DIVERGENT', 'Diferença de quantidade', '[]', '[]', '[]')`);
        await tx.execute(sql`INSERT INTO ai_suggestions (id, organization_id, requested_by_user_id, target_domain, target_entity_type, origin, provider, model_name, model_version, confidence_score, confidence_band, review_status, input_hash, retain_until)
          VALUES (${ids.ai_suggestions}, ${org}, ${user}, 'CATALOG_DESCRIPTION', 'canonical_product', 'AI_GENERATED', 'test-provider', 'test-model', '1.0', 0.850, 'HIGH', 'PENDING_REVIEW', repeat('b', 64), now() + interval '90 days')`);
        await tx.execute(sql`INSERT INTO ai_suggestion_events (id, suggestion_id, organization_id, actor_user_id, event_type, to_status)
          VALUES (${ids.ai_suggestion_events}, ${ids.ai_suggestions}, ${org}, ${user}, 'GENERATED', 'PENDING_REVIEW')`);
      });
    }
  });

  afterAll(async () => {
    await drop?.();
  });

  it("requires RLS and matrix coverage for every business and auth table", async () => {
    const rows = await getDb().execute<{
      tablename: string;
      rowsecurity: boolean;
    }>(sql`
      SELECT schemaname || '.' || tablename AS tablename, rowsecurity
      FROM pg_tables WHERE schemaname IN ('public', 'supplyhub_auth')
    `);
    expect(rows.map(({ tablename }) => tablename).sort()).toEqual(
      [
        ...tables.map(([table]) => "public." + table),
        ...catalogs.map((table) => "public." + table),
        ...negotiationTables.map((table) => "public." + table),
        ...serverOnly.map(([schema, table]) => schema + "." + table),
      ].sort(),
    );
    expect(rows.filter(({ rowsecurity }) => !rowsecurity)).toEqual([]);
  });

  it("does not expose negotiation relations without a tenant identity", async () => {
    await inTenant(undefined, async (tx) => {
      for (const table of negotiationTables) {
        const rows = await tx.execute(
          sql`SELECT * FROM ${sql.identifier(table)}`,
        );
        expect([...rows], table).toEqual([]);
      }
    });
  });

  for (const profile of [...profiles, "ANONYMOUS"] as const) {
    it(`${profile}: reads only authorized rows and cannot change rows in another tenant`, async () => {
      const own = profile === "ANONYMOUS" ? undefined : fixtures[profile];
      const foreign = fixtures[profile === "ADMIN" ? "BUYER" : "ADMIN"];
      const active = own && profile !== "SUSPENDED";
      await inTenant(own?.identity, async (tx) => {
        for (const [table] of tables) {
          const rows = await tx.execute(
            sql`SELECT id FROM ${sql.identifier(table)}`,
          );
          expect([...rows], table).toEqual(
            active ? [{ id: own.ids[table] }] : [],
          );
        }
        for (const name of catalogs) {
          const rows = await tx.execute(
            sql`SELECT id FROM ${sql.identifier(name)}`,
          );
          expect(rows.length, name).toBe(active ? 1 : 0);
        }
      });
      for (const [table, rights] of tables) {
        const update = sql.identifier(rights.update ?? "id");
        const name = sql.identifier(table);
        const write = inTenant(own?.identity, (tx) =>
          rights.delete
            ? tx.execute(
                sql`DELETE FROM ${name} WHERE id = ${foreign.ids[table]} RETURNING id`,
              )
            : tx.execute(
                sql`UPDATE ${name} SET ${update} = ${update} WHERE id = ${foreign.ids[table]} RETURNING id`,
              ),
        );
        if (rights.delete || rights.update)
          expect([...(await write)], table).toEqual([]);
        else await expect(write, table).rejects.toMatchObject(permissionDenied);
      }
      for (const [schema, table, pk] of serverOnly) {
        const name = sql`${sql.identifier(schema)}.${sql.identifier(table)}`;
        const column = sql.identifier(pk);
        await expect(
          inTenant(own?.identity, (tx) =>
            tx.execute(sql`SELECT ${column} FROM ${name}`),
          ),
          table,
        ).rejects.toMatchObject(permissionDenied);
        await expect(
          inTenant(own?.identity, (tx) => tx.execute(sql`DELETE FROM ${name}`)),
          table,
        ).rejects.toMatchObject(permissionDenied);
      }
    });
  }

  it("keeps supplier document storage manager-only alongside negotiation storage", async () => {
    const manager = fixtures.ADMIN;
    const seller = fixtures.SUPPLIER;
    const managerObjectId = randomUUID();
    const sellerObjectId = randomUUID();
    const unlinkedNegotiationId = randomUUID();
    const unlinkedOrderAttachmentId = randomUUID();
    await getDb().execute(sql`
      INSERT INTO private_storage_objects
        (id, organization_id, object_key, entity_type, entity_id, mime, size_bytes, sha256, retain_until, scan_status)
      VALUES
        (${managerObjectId}, ${manager.identity.organizationId}, ${randomUUID()}, 'supplier_compliance_document', ${manager.ids.organization_documents}, 'application/pdf', 1, repeat('a', 64), now(), 'clean'),
        (${sellerObjectId}, ${seller.identity.organizationId}, ${randomUUID()}, 'supplier_compliance_document', ${seller.ids.organization_documents}, 'application/pdf', 1, repeat('a', 64), now(), 'clean'),
        (${unlinkedNegotiationId}, ${manager.identity.organizationId}, ${randomUUID()}, 'rfq_negotiation', ${manager.ids.rfq_invites}, 'application/pdf', 1, repeat('a', 64), now(), 'clean'),
        (${unlinkedOrderAttachmentId}, ${manager.identity.organizationId}, ${randomUUID()}, 'purchase_order', ${manager.ids.purchase_orders}, 'application/pdf', 1, repeat('a', 64), now(), 'clean')
    `);
    const read = async (identity?: TenantIdentity) => [
      ...(await inTenant(identity, (tx) =>
        tx.execute(sql`
            SELECT id FROM private_storage_objects
            WHERE id IN (${managerObjectId}, ${sellerObjectId}, ${unlinkedNegotiationId}, ${unlinkedOrderAttachmentId})
          `),
      )),
    ];
    expect(await read(manager.identity)).toEqual([{ id: managerObjectId }]);
    expect(await read(seller.identity)).toEqual([]);
    expect(await read()).toEqual([]);
  });

  it("requires role-appropriate writes in the current tenant and rejects spoofed write scope", async () => {
    const {
      ADMIN: admin,
      SUPPLIER: supplier,
      BUYER: buyer,
      VIEWER: viewer,
      SUSPENDED: suspended,
    } = fixtures;
    const updateOrg = (id: string) =>
      sql`UPDATE organizations SET legal_name = legal_name WHERE id = ${id} RETURNING id`;
    expect(
      await inTenant(admin.identity, (tx) =>
        tx.execute(updateOrg(admin.ids.organizations)),
      ),
    ).toHaveLength(1);
    for (const actor of [supplier, buyer, viewer, suspended]) {
      expect(
        await inTenant(actor.identity, (tx) =>
          tx.execute(updateOrg(actor.ids.organizations)),
        ),
      ).toHaveLength(0);
    }
    const writeTier = (
      offerId: string,
    ) => sql`INSERT INTO supplier_offer_price_tiers
      (offer_id, min_quantity, unit_price_cents) VALUES (${offerId}, 2, 100)`;
    await expect(
      inTenant(supplier.identity, (tx) =>
        tx.execute(writeTier(supplier.ids.supplier_offers)),
      ),
    ).resolves.toBeDefined();
    for (const [actor, target] of [
      [supplier, admin],
      [viewer, viewer],
      [buyer, buyer],
      [suspended, suspended],
    ]) {
      await expect(
        inTenant(actor.identity, (tx) =>
          tx.execute(writeTier(target.ids.supplier_offers)),
        ),
      ).rejects.toMatchObject(permissionDenied);
    }
    const lgpd = (
      org: string,
      user: string,
      subject: string,
    ) => sql`INSERT INTO lgpd_requests
      (organization_id, requester_user_id, subject_user_id, type, due_at)
      VALUES (${org}, ${user}, ${subject}, 'ACCESS', now()) RETURNING id`;
    await expect(
      inTenant(viewer.identity, (tx) =>
        tx.execute(
          lgpd(admin.ids.organizations, viewer.ids.users, viewer.ids.users),
        ),
      ),
    ).rejects.toMatchObject(permissionDenied);
    await expect(
      inTenant(viewer.identity, (tx) =>
        tx.execute(
          lgpd(viewer.ids.organizations, viewer.ids.users, admin.ids.users),
        ),
      ),
    ).rejects.toMatchObject(permissionDenied);
    expect(
      await inTenant(viewer.identity, (tx) =>
        tx.execute(
          lgpd(viewer.ids.organizations, viewer.ids.users, viewer.ids.users),
        ),
      ),
    ).toHaveLength(1);
    await expect(
      withTenant(suspended.identity, "company:read", async () => null),
    ).rejects.toMatchObject({ status: 403 });

    const globalApprovedMediaId = randomUUID();
    const globalPendingMediaId = randomUUID();
    await getDb().execute(sql`INSERT INTO product_media
      (id, product_id, organization_id, scope, source_type, external_url, mime, sort_order, alt_text, provenance, license, review_status, created_by_user_id)
      VALUES
        (${globalApprovedMediaId}, ${productId}, ${admin.ids.organizations}, 'GLOBAL', 'AUTHORIZED_URL', 'https://cdn.supplyhub.com.br/global-ok.png', 'image/png', 0, 'Global ok', 'Fabricante', 'Autorizada', 'APPROVED', ${admin.ids.users}),
        (${globalPendingMediaId}, ${productId}, ${admin.ids.organizations}, 'GLOBAL', 'AUTHORIZED_URL', 'https://cdn.supplyhub.com.br/global-pending.png', 'image/png', 1, 'Global pending', 'Fabricante', 'Autorizada', 'PENDING', ${admin.ids.users})`);

    await inTenant(buyer.identity, async (tx) => {
      expect(
        await tx.execute(
          sql`SELECT id FROM product_media WHERE id = ${globalApprovedMediaId}`,
        ),
      ).toHaveLength(1);
      expect(
        await tx.execute(
          sql`SELECT id FROM product_media WHERE id = ${globalPendingMediaId}`,
        ),
      ).toHaveLength(0);
    });
    expect(
      await inTenant(supplier.identity, (tx) =>
        tx.execute(
          sql`UPDATE product_media SET alt_text = 'hack' WHERE id = ${globalApprovedMediaId} RETURNING id`,
        ),
      ),
    ).toHaveLength(0);
    expect(
      await inTenant(supplier.identity, (tx) =>
        tx.execute(
          sql`DELETE FROM product_media WHERE id = ${globalApprovedMediaId} RETURNING id`,
        ),
      ),
    ).toHaveLength(0);
    await expect(
      inTenant(supplier.identity, (tx) =>
        tx.execute(sql`INSERT INTO product_media
          (product_id, organization_id, scope, source_type, external_url, mime, sort_order, alt_text, provenance, license, created_by_user_id)
          VALUES (${productId}, ${supplier.ids.organizations}, 'GLOBAL', 'AUTHORIZED_URL', 'https://cdn.supplyhub.com.br/spoof.png', 'image/png', 0, 'Spoof', 'Origem', 'Licenca', ${supplier.ids.users})`),
      ),
    ).rejects.toMatchObject(permissionDenied);
    for (const actor of [buyer, viewer, suspended]) {
      await expect(
        inTenant(actor.identity, (tx) =>
          tx.execute(sql`INSERT INTO product_media
            (product_id, organization_id, source_type, external_url, mime, sort_order, alt_text, provenance, license, created_by_user_id)
            VALUES (${productId}, ${actor.ids.organizations}, 'AUTHORIZED_URL', 'https://cdn.supplyhub.com.br/nope.png', 'image/png', 0, 'Nope', 'Origem', 'Licenca', ${actor.ids.users})`),
        ),
      ).rejects.toMatchObject(permissionDenied);
    }
    await getDb().execute(
      sql`DELETE FROM product_media WHERE id IN (${globalApprovedMediaId}, ${globalPendingMediaId})`,
    );

    const publicSnapshotId = randomUUID();
    await getDb().execute(sql`INSERT INTO product_price_snapshots
      (id, product_id, owner_organization_id, supplier_organization_id, source, visibility, offer_id, unit_price_cents, normalized_unit_price_cents, base_unit, pack_unit, pack_quantity, quantity, retain_until)
      VALUES
        (${publicSnapshotId}, ${productId}, NULL, ${supplier.ids.organizations}, 'PUBLIC_OFFER', 'PUBLIC', ${supplier.ids.supplier_offers}, 5000, '50.0000', 'UN', 'CX', '100', '1', now() + interval '365 days')`);

    await inTenant(buyer.identity, async (tx) => {
      expect(
        await tx.execute(
          sql`SELECT id FROM product_price_snapshots WHERE id = ${publicSnapshotId}`,
        ),
      ).toHaveLength(1);
      expect(
        await tx.execute(
          sql`SELECT id FROM product_price_snapshots WHERE id = ${admin.ids.product_price_snapshots}`,
        ),
      ).toHaveLength(0);
    });
    expect(
      await inTenant(suspended.identity, (tx) =>
        tx.execute(
          sql`SELECT id FROM product_price_snapshots WHERE id = ${publicSnapshotId}`,
        ),
      ),
    ).toHaveLength(0);
    await expect(
      inTenant(buyer.identity, (tx) =>
        tx.execute(sql`INSERT INTO product_price_snapshots
          (product_id, owner_organization_id, supplier_organization_id, source, visibility, offer_id, unit_price_cents, normalized_unit_price_cents, base_unit, pack_unit, pack_quantity, quantity, retain_until)
          VALUES (${productId}, NULL, ${supplier.ids.organizations}, 'PUBLIC_OFFER', 'PUBLIC', ${supplier.ids.supplier_offers}, 100, '1.0000', 'UN', 'UN', '1', '1', now() + interval '365 days')`),
      ),
    ).rejects.toMatchObject(permissionDenied);
    await expect(
      inTenant(buyer.identity, (tx) =>
        tx.execute(sql`INSERT INTO product_price_snapshots
          (product_id, owner_organization_id, supplier_organization_id, source, visibility, quote_id, unit_price_cents, normalized_unit_price_cents, base_unit, pack_unit, pack_quantity, quantity, retain_until)
          VALUES (${productId}, ${buyer.ids.organizations}, ${admin.ids.organizations}, 'OWN_QUOTE', 'TENANT_PRIVATE', ${admin.ids.quotes}, 100, '1.0000', 'UN', 'UN', '1', '1', now() + interval '365 days')`),
      ),
    ).rejects.toMatchObject(permissionDenied);
    await getDb().execute(
      sql`DELETE FROM product_price_snapshots WHERE id = ${publicSnapshotId}`,
    );
  });

  it("restricts ingestion job parent and mapping updates to the job tenant", async () => {
    const { ADMIN: admin, SUPPLIER: supplier } = fixtures;
    const jobId = randomUUID();
    await getDb().execute(sql`INSERT INTO ingestion_jobs
      (id, supplier_organization_id, source_type, source_filename, source_sha256, idempotency_key, correlation_id)
      VALUES (${jobId}, ${admin.ids.organizations}, 'XLSX', 'child.xlsx', ${"0".repeat(64)}, 'child', 'child')`);

    const updateParent = (parentId: string) => sql`
      UPDATE ingestion_jobs SET parent_job_id = ${parentId} WHERE id = ${jobId} RETURNING id`;
    const updateMapping = (mappingId: string) => sql`
      UPDATE ingestion_jobs SET mapping_id = ${mappingId} WHERE id = ${jobId} RETURNING id`;

    await expect(
      inTenant(admin.identity, (tx) =>
        tx.execute(updateParent(supplier.ids.ingestion_jobs)),
      ),
    ).rejects.toMatchObject(permissionDenied);
    await expect(
      inTenant(admin.identity, (tx) =>
        tx.execute(updateMapping(supplier.ids.catalog_import_mappings)),
      ),
    ).rejects.toMatchObject(permissionDenied);
    await inTenant(admin.identity, async (tx) => {
      expect(await tx.execute(updateParent(admin.ids.ingestion_jobs))).toEqual([
        { id: jobId },
      ]);
      expect(
        await tx.execute(updateMapping(admin.ids.catalog_import_mappings)),
      ).toEqual([{ id: jobId }]);
    });
  });

  it("allows private price snapshots from tenant writers but not viewers", async () => {
    const privateSnapshot = ({ ids }: Fixture) =>
      sql`INSERT INTO product_price_snapshots
        (product_id, owner_organization_id, supplier_organization_id, source, visibility, quote_id, unit_price_cents, normalized_unit_price_cents, base_unit, pack_unit, pack_quantity, quantity, retain_until)
        VALUES (${productId}, ${ids.organizations}, ${ids.organizations}, 'OWN_QUOTE', 'TENANT_PRIVATE', ${ids.quotes}, 100, '100.0000', 'UN', 'UN', '1', '1', now() + interval '365 days')
        RETURNING id`;

    for (const actor of [fixtures.ADMIN, fixtures.BUYER, fixtures.SUPPLIER]) {
      expect(
        await inTenant(actor.identity, (tx) =>
          tx.execute(privateSnapshot(actor)),
        ),
      ).toHaveLength(1);
    }
    await expect(
      inTenant(fixtures.VIEWER.identity, (tx) =>
        tx.execute(privateSnapshot(fixtures.VIEWER)),
      ),
    ).rejects.toMatchObject(permissionDenied);
  });

  it("shows only an explicitly shared RFQ to an invited supplier and never exposes magic token hashes", async () => {
    const buyer = fixtures.BUYER;
    const supplier = fixtures.SUPPLIER;
    const inviteId = randomUUID();
    await getDb()
      .execute(sql`INSERT INTO rfq_invites (id, rfq_id, supplier_organization_id)
      VALUES (${inviteId}, ${buyer.ids.rfqs}, ${supplier.ids.organizations})`);
    await inTenant(supplier.identity, async (tx) => {
      expect(
        await tx.execute(sql`SELECT id FROM rfqs WHERE id = ${buyer.ids.rfqs}`),
      ).toHaveLength(1);
      expect(
        await tx.execute(
          sql`SELECT id FROM rfq_items WHERE id = ${buyer.ids.rfq_items}`,
        ),
      ).toHaveLength(1);
      expect(
        await tx.execute(
          sql`SELECT id FROM quotes WHERE id = ${buyer.ids.quotes}`,
        ),
      ).toHaveLength(0);
    });
    await expect(
      inTenant(supplier.identity, (tx) =>
        tx.execute(sql`SELECT magic_token_hash FROM rfq_invites`),
      ),
    ).rejects.toMatchObject(permissionDenied);
  });

  it("exposes only the matching active invite to a magic token, not a tenant session", async () => {
    vi.stubEnv("VERCEL", undefined);
    const supplier = fixtures.SUPPLIER;
    const verify = (token: string) =>
      verifyMagic(
        request("POST", "/api/notifications/magic-links/verify", { token }),
      );
    const response = await verify(supplier.token);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      id: supplier.ids.rfq_invites,
      rfqId: supplier.ids.rfqs,
      supplierOrganizationId: supplier.ids.organizations,
    });
    expect((await verify(fixtures.SUSPENDED.token)).status).toBe(410);
    expect((await verify("")).status).toBe(401);
    expect(
      await inTenant(undefined, (tx) =>
        tx.execute(sql`SELECT id FROM rfq_invites`),
      ),
    ).toHaveLength(0);
  });
  it("uses one quota row for unknown tokens without charging a known invite", async () => {
    await resetRateLimitsForTests();
    const path = "/api/notifications/magic-links/verify";
    const { limit } =
      RATE_LIMIT_POLICIES["POST /api/notifications/magic-links/verify"];
    const verify = (token: string) =>
      verifyMagic(request("POST", path, { token }));
    expect((await verify(generateMagicToken())).status).toBe(401);
    for (let i = 0; i < limit + 1; i++) await verify(generateMagicToken());
    expect((await verify(generateMagicToken())).status).toBe(429);
    expect(await getDb().select().from(routeRateLimitBuckets)).toHaveLength(1);
    expect((await verify(fixtures.SUPPLIER.token)).status).toBe(200);
    expect(await getDb().select().from(routeRateLimitBuckets)).toHaveLength(2);
  });
});
