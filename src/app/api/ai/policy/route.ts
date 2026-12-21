import { getAiGovernancePolicy } from "@/modules/ai-governance";
import { json, respond } from "@/modules/auth-orgs/http";

export function GET(request: Request) {
  return respond(
    async () => json({ policy: getAiGovernancePolicy() }),
    request,
  );
}
