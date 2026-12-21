"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { errorText, requestJson } from "@/modules/rfq/client";

import type { orderStatus } from "./labels";

const supplierTransitions = {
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
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const transition =
    side === "supplier"
      ? supplierTransitions[status as keyof typeof supplierTransitions]
      : undefined;
  const canCancel = status === "PENDING_CONFIRMATION" || status === "CONFIRMED";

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
          side: "supplier",
        });
        router.refresh();
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  async function cancelOrder() {
    setPending(true);
    setError("");
    try {
      await requestJson(`/api/orders/${id}`, "PATCH", {
        status: "CANCELLED",
        side,
        reason: cancelReason.trim(),
      });
      setShowCancel(false);
      setCancelReason("");
      router.refresh();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2 print:hidden">
      <div className="flex flex-wrap gap-2">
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
                : transition?.[1]}
          </Button>
        )}
        {detail && canCancel && (
          <Button
            variant="destructive"
            onClick={() => setShowCancel((open) => !open)}
            disabled={pending}
          >
            Cancelar pedido
          </Button>
        )}
      </div>
      {showCancel && (
        <div className="flex flex-wrap items-center gap-2 rounded border p-2 text-sm">
          <input
            className="min-w-60 flex-1 rounded border px-2 py-1"
            placeholder="Motivo do cancelamento"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            minLength={3}
          />
          <Button
            variant="destructive"
            onClick={cancelOrder}
            disabled={pending || cancelReason.trim().length < 3}
          >
            Confirmar cancelamento
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="w-full text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
