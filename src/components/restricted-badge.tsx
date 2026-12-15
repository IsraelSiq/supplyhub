import { ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  DOCUMENT_TYPE_LABELS,
  type DocumentType,
} from "@/modules/compliance/restriction";

export function RestrictedBadge({
  requiredDocs = [],
}: {
  requiredDocs?: readonly DocumentType[];
}) {
  const title = requiredDocs.length
    ? `Exige: ${requiredDocs.map((doc) => DOCUMENT_TYPE_LABELS[doc]).join(", ")}`
    : "Venda restrita";
  return (
    <Badge variant="destructive" title={title}>
      <ShieldAlert data-icon="inline-start" />
      Venda restrita
    </Badge>
  );
}
