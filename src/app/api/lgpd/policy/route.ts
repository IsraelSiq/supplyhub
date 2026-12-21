import { json, respond } from "@/modules/auth-orgs/http";
import { getLgpdRetentionPolicy, LGPD_DATA_INVENTORY } from "@/modules/lgpd";

export async function GET(request: Request) {
  return respond(async () => {
    return json({
      policy: getLgpdRetentionPolicy(),
      inventory: LGPD_DATA_INVENTORY,
    });
  }, request);
}
