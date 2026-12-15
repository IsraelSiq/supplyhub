CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION immutable_unaccent(text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT public.unaccent('public.unaccent', $1)
$$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "canonical_products_search_tsv_idx"
  ON "canonical_products"
  USING gin (
    to_tsvector(
      'portuguese',
      immutable_unaccent(
        coalesce("name", '') || ' ' || coalesce("brand", '') || ' ' || coalesce("description", '')
      )
    )
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "canonical_products_name_trgm_idx"
  ON "canonical_products"
  USING gin (immutable_unaccent(lower("name")) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "canonical_products_brand_trgm_idx"
  ON "canonical_products"
  USING gin (immutable_unaccent(lower(coalesce("brand", ''))) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_aliases_alias_trgm_idx"
  ON "product_aliases"
  USING gin (immutable_unaccent(lower("alias")) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "canonical_products_attributes_gin_idx"
  ON "canonical_products"
  USING gin ("attributes");
