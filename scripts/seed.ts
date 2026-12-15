import "dotenv/config";
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/db";
import { seedOrganizations, seedSegments } from "@/db/seed-data";
import { hashPassword } from "@/modules/auth-orgs/password";
import {
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications/magic-tokens";

const demoPassword = "SupplyHubDemo2026!";
const buyerEmail = "carla@petbemestar.example";
const adminEmail = "admin@supplyhub.example";

function demoId(key: string) {
  const hash = createHash("sha256")
    .update(`supplyhub:demo:${key}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed a production database.");
  }
  const db = getDb();

  const passwordHash = await hashPassword(demoPassword);
  const demo = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('supplyhub:demo:seed'))`,
    );

    const productIds = new Map<string, string>();
    for (const segment of seedSegments) {
      const [seg] = await tx
        .insert(schema.segments)
        .values({
          slug: segment.slug,
          name: segment.name,
          description: segment.description,
          isRegulated: segment.isRegulated,
        })
        .onConflictDoUpdate({
          target: schema.segments.slug,
          set: { slug: segment.slug },
        })
        .returning({ id: schema.segments.id });

      for (const category of segment.categories) {
        const [cat] = await tx
          .insert(schema.categories)
          .values({
            segmentId: seg.id,
            slug: category.slug,
            name: category.name,
            restrictionLevel: category.restrictionLevel,
            requiredBuyerDocTypes: category.requiredBuyerDocTypes,
            attributeSchema: category.attributeSchema,
          })
          .onConflictDoUpdate({
            target: [schema.categories.segmentId, schema.categories.slug],
            set: { slug: category.slug },
          })
          .returning({ id: schema.categories.id });

        for (const product of category.products) {
          const [existing] = await tx
            .select({ id: schema.canonicalProducts.id })
            .from(schema.canonicalProducts)
            .where(
              and(
                eq(schema.canonicalProducts.categoryId, cat.id),
                eq(schema.canonicalProducts.name, product.name),
                product.brand === undefined
                  ? isNull(schema.canonicalProducts.brand)
                  : eq(schema.canonicalProducts.brand, product.brand),
              ),
            )
            .orderBy(
              schema.canonicalProducts.createdAt,
              schema.canonicalProducts.id,
            )
            .limit(1);
          const [prod] = existing
            ? [existing]
            : await tx
                .insert(schema.canonicalProducts)
                .values({
                  categoryId: cat.id,
                  name: product.name,
                  brand: product.brand,
                  gtinEan: product.gtinEan,
                  ncm: product.ncm,
                  baseUnit: product.baseUnit,
                  restricted: product.restricted ?? false,
                  requiredBuyerDocTypes: product.requiredBuyerDocTypes ?? [],
                  attributes: product.attributes ?? {},
                })
                .returning({ id: schema.canonicalProducts.id });
          productIds.set(product.key, prod.id);

          if (product.aliases?.length) {
            await tx
              .insert(schema.productAliases)
              .values(
                product.aliases.map((alias) => ({ productId: prod.id, alias })),
              )
              .onConflictDoNothing();
          }
        }
      }
    }

    const demoOrganizations = new Map<
      string,
      { organizationId: string; userId: string }
    >();
    for (const org of seedOrganizations) {
      const [organization] = await tx
        .insert(schema.organizations)
        .values({
          legalName: org.legalName,
          tradeName: org.tradeName,
          cnpj: org.cnpj,
          isBuyer: org.isBuyer,
          isSupplier: org.isSupplier,
          status: "ACTIVE",
          email: org.email,
          whatsapp: org.whatsapp,
          cep: org.cep,
          state: org.state,
          city: org.city,
        })
        .onConflictDoUpdate({
          target: schema.organizations.cnpj,
          set: { cnpj: org.cnpj },
        })
        .returning({ id: schema.organizations.id });

      const [user] = await tx
        .insert(schema.users)
        .values({ name: org.user.name, email: org.user.email })
        .onConflictDoUpdate({
          target: schema.users.email,
          set: { email: org.user.email },
        })
        .returning({ id: schema.users.id });
      await tx
        .insert(schema.memberships)
        .values({
          organizationId: organization.id,
          userId: user.id,
          role: "OWNER",
        })
        .onConflictDoNothing();
      await tx
        .insert(schema.authCredentials)
        .values({
          userId: user.id,
          passwordHash,
        })
        .onConflictDoNothing();
      demoOrganizations.set(org.user.email, {
        organizationId: organization.id,
        userId: user.id,
      });

      for (const area of org.coverage ?? []) {
        const coverage = schema.supplierCoverageAreas;
        const [existing] = await tx
          .select({ id: coverage.id })
          .from(coverage)
          .where(
            and(
              eq(coverage.organizationId, organization.id),
              eq(coverage.type, area.type),
              "state" in area
                ? eq(coverage.state, area.state)
                : isNull(coverage.state),
              "city" in area
                ? eq(coverage.city, area.city)
                : isNull(coverage.city),
              "cepStart" in area
                ? eq(coverage.cepStart, area.cepStart)
                : isNull(coverage.cepStart),
              "cepEnd" in area
                ? eq(coverage.cepEnd, area.cepEnd)
                : isNull(coverage.cepEnd),
            ),
          )
          .limit(1);
        if (!existing)
          await tx
            .insert(coverage)
            .values({ ...area, organizationId: organization.id });
      }

      for (const offer of org.offers ?? []) {
        const productId = productIds.get(offer.productKey);
        if (!productId)
          throw new Error(`Unknown product key: ${offer.productKey}`);
        const [inserted] = await tx
          .insert(schema.supplierOffers)
          .values({
            supplierOrganizationId: organization.id,
            productId,
            sku: offer.sku,
            priceMode: offer.priceMode,
            referencePriceCents: offer.referencePriceCents,
            packUnit: offer.packUnit,
            packQuantity: String(offer.packQuantity),
          })
          .onConflictDoNothing()
          .returning({ id: schema.supplierOffers.id });
        if (inserted && offer.tiers?.length) {
          await tx
            .insert(schema.supplierOfferPriceTiers)
            .values(
              offer.tiers.map((tier) => ({ offerId: inserted.id, ...tier })),
            );
        }
      }
    }

    const buyer = demoOrganizations.get(buyerEmail)!;
    const adminId = demoId("platform-admin");
    await tx
      .insert(schema.users)
      .values({
        id: adminId,
        email: adminEmail,
        name: "Admin Demo",
        platformRole: "PLATFORM_ADMIN",
      })
      .onConflictDoNothing({ target: schema.users.id });
    await tx
      .insert(schema.authCredentials)
      .values({
        userId: adminId,
        passwordHash,
      })
      .onConflictDoNothing();
    await tx
      .insert(schema.memberships)
      .values({
        organizationId: buyer.organizationId,
        userId: adminId,
        role: "VIEWER",
      })
      .onConflictDoNothing();

    const now = new Date();
    const demoWindowMs = 30 * 24 * 60 * 60 * 1000;
    const rfqId = demoId("rfq");
    const [insertedRfq] = await tx
      .insert(schema.rfqs)
      .values({
        id: rfqId,
        buyerOrganizationId: buyer.organizationId,
        createdByUserId: buyer.userId,
        title: "Cotação demo — materiais para a clínica",
        status: "OPEN",
        mode: "TARGETED",
        deliveryCep: "90450000",
        deliveryState: "RS",
        deliveryCity: "Porto Alegre",
        deadlineAt: new Date(now.getTime() + demoWindowMs),
        sentAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: schema.rfqs.id });
    if (!insertedRfq) return { rfqId, responseLinks: [] };

    await tx.insert(schema.rfqItems).values([
      {
        rfqId,
        productId: productIds.get("luva-procedimento-m")!,
        description: "Luva de procedimento M",
        quantity: "100",
        unit: "UN",
        position: 0,
      },
      {
        rfqId,
        productId: productIds.get("papel-a4")!,
        description: "Papel sulfite A4",
        quantity: "500",
        unit: "UN",
        position: 1,
      },
    ]);
    const tokens = new MagicTokenService(createDrizzleMagicTokenStore(tx));
    const responseLinks = [];
    for (const supplier of seedOrganizations.filter((org) => org.isSupplier)) {
      const [invite] = await tx
        .insert(schema.rfqInvites)
        .values({
          rfqId,
          supplierOrganizationId: demoOrganizations.get(supplier.user.email)!
            .organizationId,
        })
        .returning({ id: schema.rfqInvites.id });
      const { token } = await tokens.issueToken(invite.id, {
        ttlMs: demoWindowMs,
      });
      responseLinks.push({
        supplier: supplier.tradeName,
        path: `/responder/${token}`,
      });
    }
    return { rfqId, responseLinks };
  });

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.canonicalProducts);
  console.log(
    `Seed concluído: ${seedSegments.length} segmentos demo, ${count} produtos no banco, ${seedOrganizations.length} empresas demo.`,
  );
  console.log(`Cotação demo: /cotacoes/${demo.rfqId}`);
  for (const { supplier, path } of demo.responseLinks) {
    console.log(`Convite demo (${supplier}): ${path}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
