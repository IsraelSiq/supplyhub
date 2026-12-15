import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RestrictedBadge } from "@/components/restricted-badge";
import type { PreviewProduct } from "@/lib/catalog-preview";
import type { DocumentType } from "@/modules/compliance/restriction";

export function ProductCard({ product }: { product: PreviewProduct }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{product.name}</CardTitle>
        <CardDescription>
          {product.brand ? `${product.brand} · ` : ""}
          {product.categoryName}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{product.segmentName}</Badge>
        <Badge variant="outline">Unidade base: {product.baseUnit}</Badge>
        {product.restricted && (
          <RestrictedBadge
            requiredDocs={product.requiredDocs as DocumentType[]}
          />
        )}
        <span className="w-full text-xs text-muted-foreground">
          {product.supplierNames.length
            ? `Fornecedores: ${product.supplierNames.join(", ")}`
            : "Nenhum fornecedor cadastrado ainda"}
        </span>
      </CardContent>
    </Card>
  );
}
