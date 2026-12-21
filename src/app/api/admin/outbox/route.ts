import { getDb } from "@/db";
import { json, respond } from "@/modules/auth-orgs/http";
import { requirePlatformAdmin } from "@/modules/auth-orgs/viewer";
import { getOutboxMetrics } from "@/modules/observability";
import { listDeadLetterJobs } from "@/modules/worker";

export function GET(request: Request) {
  return respond(async (correlationId) => {
    await requirePlatformAdmin({ request, correlationId });
    const db = getDb();
    const [metrics, deadLetter] = await Promise.all([
      getOutboxMetrics(db),
      listDeadLetterJobs(db, 20),
    ]);
    return json({ metrics, deadLetter });
  }, request);
}
