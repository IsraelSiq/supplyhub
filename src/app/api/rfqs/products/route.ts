import { json, requireSession, respond } from "@/modules/auth-orgs/http";
import { searchBasketProducts } from "@/modules/rfq/matching";

export function GET(request: Request) {
  return respond(async () => {
    await requireSession();
    const query = new URL(request.url).searchParams
      .get("q")
      ?.trim()
      .slice(0, 120);
    return json({ products: query ? await searchBasketProducts(query) : [] });
  });
}
