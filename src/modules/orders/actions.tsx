"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { errorText, requestJson } from "@/modules/rfq/client";

import type { orderStatus } from "./labels";

const transitions = {
  PENDING_CONFIRMATION: ["CONFIRMED", "Confirmar pedido"],
  CONFIRMED: ["INVOICED", "Marcar como faturado"],
  INVOICED: ["SHIPPED", "Marcar como enviado"],
  SHIPPED: ["DELIVERED", "Marcar como entregue"],
} as const;

export function OrderActions({
  id,
  side,
  status,
  detail = false,
}: {
  id: string;
  side: "buyer" | "supplier";
  status: keyof typeof orderStatus;
  detail?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const transition = transitions[status as keyof typeof transitions];
  async function act() {
    setPending(true);
    setError("");
    try {
      if (side === "buyer") {
        const draft = await requestJson<{ id: string }>(
          `/api/orders/${id}/requote`,
          "POST",
        );
        router.push(`/cotacoes/nova?rascunho=${draft.id}`);
      } else if (transition) {
        await requestJson(`/api/orders/${id}`, "PATCH", {
          status: transition[0],
        });
        router.refresh();
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {detail && (
        <Button variant="outline" onClick={() => window.print()}>
          Imprimir / salvar PDF
        </Button>
      )}
      {(side === "buyer" || transition) && (
        <Button onClick={act} disabled={pending}>
          {pending
            ? "Aguarde…"
            : side === "buyer"
              ? "Recotar em 1 clique"
              : transition[1]}
        </Button>
      )}
      {error && (
        <p role="alert" className="w-full text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
