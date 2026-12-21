import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { rfqInvites, routeRateLimitBuckets } from "@/db/schema";

export async function findRateLimitedInvite(tokenHash: string) {
  const [invite] = await getDb()
    .select({ id: rfqInvites.id })
    .from(rfqInvites)
    .where(eq(rfqInvites.magicTokenHash, tokenHash));
  return invite?.id;
}

export async function consumeBucket(
  key: string,
  limit: number,
  windowSeconds: number,
) {
  const [{ attempts, resetsAt }] = await getDb().execute<{
    attempts: number;
    resetsAt: string;
  }>(sql`
    WITH expired AS (
      DELETE FROM ${routeRateLimitBuckets} WHERE key IN (
        SELECT key FROM ${routeRateLimitBuckets}
        WHERE resets_at <= now() AND key <> ${key}
        ORDER BY resets_at LIMIT 20 FOR UPDATE SKIP LOCKED
      )
    )
    INSERT INTO ${routeRateLimitBuckets} AS bucket (key, attempts, resets_at)
    VALUES (${key}, 1, now() + ${windowSeconds}::integer * interval '1 second')
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE WHEN bucket.resets_at <= now() THEN 1
                      ELSE least(bucket.attempts + 1, ${limit + 1}) END,
      resets_at = CASE WHEN bucket.resets_at <= now() THEN excluded.resets_at
                       ELSE bucket.resets_at END
    RETURNING attempts, resets_at::text AS "resetsAt"
  `);
  return { attempts, resetsAt: new Date(resetsAt).getTime() };
}

export async function resetRateLimitsForTests() {
  if (process.env.NODE_ENV !== "test") throw new Error("Test-only reset.");
  await getDb().delete(routeRateLimitBuckets);
}
