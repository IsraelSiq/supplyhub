import { Badge } from "@/components/ui/badge";
import type { OfferAvailabilityView } from "@/modules/catalog/availability";

const VARIANT_BY_STATUS: Record<
  OfferAvailabilityView["effectiveStatus"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  AVAILABLE: "secondary",
  LIMITED: "outline",
  UNAVAILABLE: "destructive",
  UNKNOWN: "outline",
  STALE: "outline",
};

export function OfferAvailabilityBadge({
  availability,
  compact = false,
}: {
  availability: OfferAvailabilityView;
  compact?: boolean;
}) {
  const showQuantity =
    (availability.effectiveStatus === "AVAILABLE" ||
      availability.effectiveStatus === "LIMITED") &&
    availability.quantity !== null;

  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant={VARIANT_BY_STATUS[availability.effectiveStatus]}
          className={
            availability.effectiveStatus === "STALE"
              ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              : availability.effectiveStatus === "AVAILABLE"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                : undefined
          }
        >
          {availability.statusLabel}
          {showQuantity ? ` · ${availability.quantity} un.` : ""}
        </Badge>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {availability.freshnessLabel}
        {!compact && availability.updatedAt
          ? ` · ${availability.sourceLabel}`
          : ""}
      </p>
      {!compact && (
        <p className="text-[11px] text-muted-foreground">
          Disponibilidade indicativa, sem reserva de estoque.
        </p>
      )}
    </div>
  );
}
