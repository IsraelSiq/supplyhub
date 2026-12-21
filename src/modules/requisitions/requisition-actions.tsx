"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { control, errorText, panel, requestJson } from "@/modules/rfq/client";

type Props = {
  requisitionId: string;
  convertedRfqId: string | null;
  convertedRfqStatus: string | null;
  capabilities: {
    canEdit: boolean;
    canSubmit: boolean;
    canApprove: boolean;
    canReject: boolean;
    selfApprovalBlocked: boolean;
    canConvert: boolean;
    canCancel: boolean;
  };
};

export function RequisitionActions({
  requisitionId,
  convertedRfqId,
  convertedRfqStatus,
  capabilities,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState("");

  async function runAction(
    path: string,
    body?: Record<string, unknown>,
    onSuccess?: (data: Record<string, unknown>) => void,
  ) {
    setBusy(true);
    setError(null);
    try {
      const data = await requestJson<Record<string, unknown>>(
        path,
        "POST",
        body,
      );
      if (onSuccess) {
        onSuccess(data);
        return;
      }
      router.refresh();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${panel} space-y-4`}>
      <h2 className="text-lg font-semibold">Ações</h2>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {capabilities.selfApprovalBlocked && (
        <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          Segregação de função ativa: como há outros aprovadores na organização,
          outro proprietário ou administrador precisa aprovar esta requisição.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {capabilities.canEdit && (
          <Link
            href={`/requisicoes/nova?editar=${requisitionId}`}
            className={buttonVariants({ variant: "outline" })}
          >
            Editar requisição
          </Link>
        )}

        {capabilities.canSubmit && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(`/api/requisitions/${requisitionId}/submit`)
            }
          >
            Enviar para aprovação
          </Button>
        )}

        {capabilities.canConvert && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(
                `/api/requisitions/${requisitionId}/convert`,
                undefined,
                (data) => {
                  const rfqId = String(data.rfqId ?? "");
                  if (rfqId) {
                    router.push(`/cotacoes/nova?rascunho=${rfqId}`);
                    return;
                  }
                  router.refresh();
                },
              )
            }
          >
            Converter em cotação (RFQ)
          </Button>
        )}

        {convertedRfqId && (
          <Link
            href={
              convertedRfqStatus === "DRAFT"
                ? `/cotacoes/nova?rascunho=${convertedRfqId}`
                : `/cotacoes/${convertedRfqId}`
            }
            className={buttonVariants({ variant: "outline" })}
          >
            {convertedRfqStatus === "DRAFT"
              ? "Abrir rascunho de cotação"
              : "Abrir cotação"}
          </Link>
        )}

        {capabilities.canCancel && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void runAction(`/api/requisitions/${requisitionId}/cancel`, {})
            }
          >
            Cancelar requisição
          </Button>
        )}
      </div>

      {(capabilities.canApprove || capabilities.canReject) && (
        <div className="space-y-3 border-t pt-4">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">
              Observação ou motivo da decisão (obrigatório ao rejeitar)
            </span>
            <textarea
              className={`${control} min-h-20`}
              maxLength={1000}
              value={decisionReason}
              onChange={(event) => setDecisionReason(event.target.value)}
              placeholder="Informe observações da aprovação ou o motivo da rejeição."
            />
          </label>
          <div className="flex flex-wrap gap-3">
            {capabilities.canApprove && (
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    `/api/requisitions/${requisitionId}/decision`,
                    {
                      decision: "APPROVE",
                      reason: decisionReason.trim() || undefined,
                    },
                  )
                }
              >
                Aprovar requisição
              </Button>
            )}
            {capabilities.canReject && (
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    `/api/requisitions/${requisitionId}/decision`,
                    {
                      decision: "REJECT",
                      reason: decisionReason.trim(),
                    },
                  )
                }
              >
                Rejeitar requisição
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
