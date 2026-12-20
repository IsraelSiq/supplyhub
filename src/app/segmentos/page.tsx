import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RestrictedBadge } from "@/components/restricted-badge";
import { getDb } from "@/db";
import {
  listSegmentsWithCategories,
  type SegmentWithCategories,
} from "@/modules/catalog";

export const dynamic = "force-dynamic";
export const metadata = { title: "Segmentos · SupplyHub" };

export default async function SegmentosPage() {
  let segments: SegmentWithCategories[] = [];
  let dbError: string | null = null;

  try {
    segments = await listSegmentsWithCategories(getDb());
  } catch (error) {
    console.error("[segmentos]", error);
    dbError =
      "Não foi possível carregar os segmentos. Tente novamente em instantes.";
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">Segmentos e categorias</h1>
        <p className="text-sm text-muted-foreground">
          Categorias comuns não têm nenhuma exigência. Categorias reguladas
          mostram o selo &quot;Venda restrita&quot; e os documentos exigidos do
          comprador (verificação na Fase 2).
        </p>
      </div>
      {dbError ? (
        <p role="alert" className="text-sm text-destructive">
          {dbError}
        </p>
      ) : (
        segments.map((segment) => (
          <Card key={segment.id}>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CardTitle className="text-xl">{segment.name}</CardTitle>
                {segment.isRegulated && (
                  <Badge variant="outline">Regulado</Badge>
                )}
              </div>
              {segment.description && (
                <CardDescription>{segment.description}</CardDescription>
              )}
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {segment.categories.map((category) => (
                  <li
                    key={category.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span>
                      {category.name}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({category.productCount}{" "}
                        {category.productCount === 1 ? "produto" : "produtos"})
                      </span>
                    </span>
                    {category.restrictionLevel === "RESTRICTED" ? (
                      <RestrictedBadge
                        requiredDocs={category.requiredBuyerDocTypes}
                      />
                    ) : (
                      <Badge variant="secondary">Livre</Badge>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
