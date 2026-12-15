import "dotenv/config";
import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { closeDb, getDb, schema } from "@/db";
import { seedOrganizations, seedSegments } from "@/db/seed-data";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed a production database.");
  }
  const db = getDb();

  await db.transaction(async (tx) => {
    const tables = (Object.values(schema) as unknown[])
      .filter((value: unknown): value is PgTable => is(value, PgTable))
      .map((table) => sql.identifier(getTableName(table)));
    await tx.execute(
      sql`TRUNCATE ${sql.join(tables, sql`, `)} RESTART IDENTITY CASCADE`,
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
          .returning({ id: schema.categories.id });

        for (const product of category.products) {
          const [prod] = await tx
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
              );
          }
        }
      }
    }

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
        .returning({ id: schema.organizations.id });

      const [user] = await tx
        .insert(schema.users)
        .values({ name: org.user.name, email: org.user.email })
        .returning({ id: schema.users.id });
      await tx.insert(schema.memberships).values({
        organizationId: organization.id,
        userId: user.id,
        role: "OWNER",
      });

      if (org.coverage?.length) {
        await tx.insert(schema.supplierCoverageAreas).values(
          org.coverage.map((area) => ({
            organizationId: organization.id,
            ...area,
          })),
        );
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
          .returning({ id: schema.supplierOffers.id });
        if (offer.tiers?.length) {
          await tx
            .insert(schema.supplierOfferPriceTiers)
            .values(
              offer.tiers.map((tier) => ({ offerId: inserted.id, ...tier })),
            );
        }
      }
    }
  });

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.canonicalProducts);
  console.log(
    `Seed concluído: ${seedSegments.length} segmentos, ${count} produtos, ${seedOrganizations.length} empresas.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
