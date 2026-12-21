"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { errorText, requestJson } from "@/modules/rfq/client";
import {
  orderAttachmentKindLabels,
  orderDivergenceReasonLabels,
  orderDivergenceStatusLabels,
  orderStatus,
} from "./labels";

type Side = "buyer" | "supplier";

export type OrderEventView = {
  id: string;
  actorOrganizationName: string;
  actorUserName: string;
  fromStatus: keyof typeof orderStatus | null;
  toStatus: keyof typeof orderStatus;
  reason: string | null;
  createdAt: string;
};

export type OrderAttachmentView = {
  id: string;
  kind: keyof typeof orderAttachmentKindLabels;
  label: string | null;
  mime: string;
  sizeBytes: number;
  scanStatus: string;
  createdAt: string;
};

export type OrderItemSummaryView = {
  purchaseOrderItemId: string;
  descriptionSnapshot: string;
  packUnit: string;
  orderedQuantity: string;
  acceptedQuantity: string;
  rejectedQuantity: string;
  remainingQuantity: string;
  excessQuantity: string;
};

export type OrderReceiptView = {
  id: string;
  receivedAt: string;
  location: string;
  notes: string | null;
  recordedByName: string;
  superseded: boolean;
  correctsReceiptId: string | null;
  correctionReason: string | null;
  items: Array<{
    id: string;
    purchaseOrderItemId: string;
    acceptedQuantity: string;
    rejectedQuantity: string;
    rejectionReason: keyof typeof orderDivergenceReasonLabels | null;
    excessJustification: string | null;
    notes: string | null;
  }>;
};

export type OrderDivergenceView = {
  id: string;
  purchaseOrderItemId: string;
  reason: keyof typeof orderDivergenceReasonLabels;
  quantity: string;
  description: string;
  status: keyof typeof orderDivergenceStatusLabels;
  reportedByName: string;
  resolutionNotes: string | null;
  createdAt: string;
};

export function OrderDetailPanel({
  orderId,
  side,
  status,
  canResolveDivergence = false,
  events,
  attachments,
  itemsSummary,
  receipts,
  divergences,
}: {
  orderId: string;
  side: Side;
  status: keyof typeof orderStatus;
  canResolveDivergence?: boolean;
  events: OrderEventView[];
  attachments: OrderAttachmentView[];
  itemsSummary: OrderItemSummaryView[];
  receipts: OrderReceiptView[];
  divergences: OrderDivergenceView[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] =
    useState<keyof typeof orderAttachmentKindLabels>("INVOICE");
  const [label, setLabel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [location, setLocation] = useState("");
  const [receiptNotes, setReceiptNotes] = useState("");
  const [finalizeReason, setFinalizeReason] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState<
    Record<string, string>
  >({});
  const pendingReceiptRef = useRef<{
    fingerprint: string;
    key: string;
  } | null>(null);
  const [quantities, setQuantities] = useState<
    Record<
      string,
      {
        accepted: string;
        rejected: string;
        rejectionReason: keyof typeof orderDivergenceReasonLabels;
        excessJustification: string;
      }
    >
  >(() =>
    Object.fromEntries(
      itemsSummary.map((item) => [
        item.purchaseOrderItemId,
        {
          accepted: item.remainingQuantity,
          rejected: "0",
          rejectionReason: "DAMAGED" as const,
          excessJustification: "",
        },
      ]),
    ),
  );

  const canUpload = status !== "CANCELLED";
  const canRecordReceipt =
    side === "buyer" &&
    (status === "SHIPPED" ||
      status === "PARTIALLY_RECEIVED" ||
      status === "DELIVERED");
  const hasOpenDivergences = divergences.some((div) => div.status === "OPEN");
  const hasRemainingItems = itemsSummary.some(
    (item) => Math.round(Number(item.remainingQuantity) * 1000) > 0,
  );
  const requiresFinalizeReason =
    hasOpenDivergences ||
    (status === "PARTIALLY_RECEIVED" && hasRemainingItems);
  const canFinalizeOrder =
    side === "buyer" &&
    (status === "PARTIALLY_RECEIVED" ||
      (status === "SHIPPED" && hasOpenDivergences));

  async function handleResolveDivergence(
    divergenceId: string,
    nextStatus: "RESOLVED" | "WAIVED",
  ) {
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/orders/${orderId}/divergences/${divergenceId}`,
        "PATCH",
        {
          status: nextStatus,
          resolutionNotes: resolutionNotes[divergenceId]?.trim() || undefined,
        },
      );
      setResolutionNotes((prev) => {
        const next = { ...prev };
        delete next[divergenceId];
        return next;
      });
      router.refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalizeOrder(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const trimmedReason = finalizeReason.trim();
      await requestJson(`/api/orders/${orderId}`, "PATCH", {
        status: "DELIVERED",
        side: "buyer",
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      });
      setFinalizeReason("");
      router.refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) {
      setError("Selecione um arquivo PDF, PNG, JPG ou WEBP.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("side", side);
      formData.append("kind", kind);
      if (label.trim()) formData.append("label", label.trim());
      const response = await fetch(`/api/orders/${orderId}/attachments`, {
        method: "POST",
        body: formData,
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(payload.error || "Não foi possível enviar o anexo.");
      }
      setFile(null);
      setLabel("");
      router.refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleReceipt(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const items = itemsSummary
        .map((item) => {
          const entry = quantities[item.purchaseOrderItemId];
          const acceptedQuantity = Number(entry?.accepted || 0);
          const rejectedQuantity = Number(entry?.rejected || 0);
          return {
            purchaseOrderItemId: item.purchaseOrderItemId,
            acceptedQuantity,
            rejectedQuantity,
            ...(rejectedQuantity > 0
              ? { rejectionReason: entry?.rejectionReason ?? "DAMAGED" }
              : {}),
            ...(entry?.excessJustification?.trim()
              ? { excessJustification: entry.excessJustification.trim() }
              : {}),
          };
        })
        .filter(
          (item) => item.acceptedQuantity > 0 || item.rejectedQuantity > 0,
        );
      if (!items.length) {
        throw new Error("Informe ao menos um item recebido ou rejeitado.");
      }
      const payload = {
        location: location.trim(),
        notes: receiptNotes.trim() || undefined,
        items,
      };
      const fingerprint = JSON.stringify(payload);
      const idempotencyKey =
        pendingReceiptRef.current?.fingerprint === fingerprint
          ? pendingReceiptRef.current.key
          : `ui-receipt-${crypto.randomUUID()}`;
      pendingReceiptRef.current = { fingerprint, key: idempotencyKey };
      await requestJson(`/api/orders/${orderId}/receipts`, "POST", {
        ...payload,
        idempotencyKey,
      });
      pendingReceiptRef.current = null;
      setLocation("");
      setReceiptNotes("");
      setQuantities(
        Object.fromEntries(
          itemsSummary.map((item) => [
            item.purchaseOrderItemId,
            {
              accepted: "0",
              rejected: "0",
              rejectionReason: "DAMAGED" as const,
              excessJustification: "",
            },
          ]),
        ),
      );
      router.refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 border-t pt-4 print:hidden">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="space-y-2">
        <h3 className="text-base font-semibold">Histórico de status</h3>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum evento registrado.
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {events.map((ev) => (
              <li key={ev.id} className="rounded border p-2">
                <span className="font-medium">
                  {ev.fromStatus
                    ? `${orderStatus[ev.fromStatus]} → ${orderStatus[ev.toStatus]}`
                    : orderStatus[ev.toStatus]}
                </span>{" "}
                · {ev.actorUserName} ({ev.actorOrganizationName}) ·{" "}
                {new Date(ev.createdAt).toLocaleString("pt-BR")}
                {ev.reason && (
                  <p className="text-muted-foreground">Motivo: {ev.reason}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-base font-semibold">Documentos do pedido</h3>
        {attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum documento anexado.
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {attachments.map((att) => (
              <li
                key={att.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
              >
                <span>
                  {orderAttachmentKindLabels[att.kind]}
                  {att.label ? ` — ${att.label}` : ""} ({att.mime},{" "}
                  {Math.max(1, Math.round(att.sizeBytes / 1024))} KB,{" "}
                  {att.scanStatus})
                </span>
                {att.scanStatus === "CLEAN" && (
                  <a
                    className="underline"
                    href={`/api/orders/${orderId}/attachments/${att.id}?side=${side}`}
                  >
                    Baixar
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
        {canUpload && (
          <form
            onSubmit={handleUpload}
            className="flex flex-wrap items-end gap-2 rounded border p-3 text-sm"
          >
            <label className="flex flex-col gap-1">
              <span>Tipo</span>
              <select
                className="rounded border px-2 py-1"
                value={kind}
                onChange={(e) =>
                  setKind(
                    e.target.value as keyof typeof orderAttachmentKindLabels,
                  )
                }
              >
                {Object.entries(orderAttachmentKindLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span>Descrição (opcional)</span>
              <input
                className="rounded border px-2 py-1"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={120}
                placeholder="Ex.: NF-e 1234"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>Arquivo (PDF/PNG/JPG/WEBP, até 10 MiB)</span>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <Button type="submit" disabled={busy}>
              Anexar documento
            </Button>
          </form>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-base font-semibold">Recebimento e divergências</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="p-2">Item</th>
                <th className="p-2">Pedido</th>
                <th className="p-2">Aceito</th>
                <th className="p-2">Rejeitado</th>
                <th className="p-2">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {itemsSummary.map((item) => (
                <tr key={item.purchaseOrderItemId} className="border-t">
                  <td className="p-2">{item.descriptionSnapshot}</td>
                  <td className="p-2">
                    {Number(item.orderedQuantity)} {item.packUnit}
                  </td>
                  <td className="p-2">{Number(item.acceptedQuantity)}</td>
                  <td className="p-2">{Number(item.rejectedQuantity)}</td>
                  <td className="p-2">{Number(item.remainingQuantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canRecordReceipt && (
          <form
            onSubmit={handleReceipt}
            className="space-y-3 rounded border p-3 text-sm"
          >
            <h4 className="font-medium">Registrar recebimento</h4>
            <div className="flex flex-wrap gap-2">
              <label className="flex flex-1 flex-col gap-1">
                <span>Local de recebimento</span>
                <input
                  required
                  minLength={2}
                  maxLength={200}
                  className="rounded border px-2 py-1"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Ex.: Almoxarifado Central"
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span>Observações (opcional)</span>
                <input
                  maxLength={1000}
                  className="rounded border px-2 py-1"
                  value={receiptNotes}
                  onChange={(e) => setReceiptNotes(e.target.value)}
                />
              </label>
            </div>
            {itemsSummary.map((item) => {
              const entry = quantities[item.purchaseOrderItemId];
              return (
                <div
                  key={item.purchaseOrderItemId}
                  className="grid gap-2 rounded border p-2 md:grid-cols-4"
                >
                  <div className="font-medium md:col-span-4">
                    {item.descriptionSnapshot} (saldo:{" "}
                    {Number(item.remainingQuantity)} {item.packUnit})
                  </div>
                  <label className="flex flex-col gap-1">
                    <span>Aceito</span>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      className="rounded border px-2 py-1"
                      value={entry?.accepted ?? "0"}
                      onChange={(e) =>
                        setQuantities((prev) => ({
                          ...prev,
                          [item.purchaseOrderItemId]: {
                            ...prev[item.purchaseOrderItemId],
                            accepted: e.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Rejeitado</span>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      className="rounded border px-2 py-1"
                      value={entry?.rejected ?? "0"}
                      onChange={(e) =>
                        setQuantities((prev) => ({
                          ...prev,
                          [item.purchaseOrderItemId]: {
                            ...prev[item.purchaseOrderItemId],
                            rejected: e.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Motivo rejeição</span>
                    <select
                      className="rounded border px-2 py-1"
                      value={entry?.rejectionReason ?? "DAMAGED"}
                      onChange={(e) =>
                        setQuantities((prev) => ({
                          ...prev,
                          [item.purchaseOrderItemId]: {
                            ...prev[item.purchaseOrderItemId],
                            rejectionReason: e.target
                              .value as keyof typeof orderDivergenceReasonLabels,
                          },
                        }))
                      }
                    >
                      {Object.entries(orderDivergenceReasonLabels).map(
                        ([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>Justificativa de excesso</span>
                    <input
                      className="rounded border px-2 py-1"
                      value={entry?.excessJustification ?? ""}
                      onChange={(e) =>
                        setQuantities((prev) => ({
                          ...prev,
                          [item.purchaseOrderItemId]: {
                            ...prev[item.purchaseOrderItemId],
                            excessJustification: e.target.value,
                          },
                        }))
                      }
                      placeholder="Se exceder pedido"
                    />
                  </label>
                </div>
              );
            })}
            <Button type="submit" disabled={busy}>
              Salvar recebimento
            </Button>
          </form>
        )}

        {receipts.length > 0 && (
          <ul className="space-y-1 text-sm">
            {receipts.map((receipt) => (
              <li key={receipt.id} className="rounded border p-2">
                <span className="font-medium">{receipt.location}</span> ·{" "}
                {new Date(receipt.receivedAt).toLocaleString("pt-BR")} ·{" "}
                {receipt.recordedByName}
                {receipt.superseded && " · (Corrigido)"}
                {receipt.correctionReason &&
                  ` · Correção: ${receipt.correctionReason}`}
              </li>
            ))}
          </ul>
        )}

        {divergences.length > 0 && (
          <div className="space-y-1 text-sm">
            <h4 className="font-medium">Ocorrências de divergência</h4>
            <ul className="space-y-1">
              {divergences.map((div) => (
                <li key={div.id} className="space-y-2 rounded border p-2">
                  <div>
                    <span className="font-medium">
                      {orderDivergenceReasonLabels[div.reason]}
                    </span>{" "}
                    · Qtd: {Number(div.quantity)} ·{" "}
                    {orderDivergenceStatusLabels[div.status]} ·{" "}
                    {div.description}
                    {div.resolutionNotes &&
                      ` · Resolução: ${div.resolutionNotes}`}
                  </div>
                  {canResolveDivergence && div.status === "OPEN" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="min-w-52 flex-1 rounded border px-2 py-1 text-xs"
                        placeholder="Observação da resolução"
                        value={resolutionNotes[div.id] ?? ""}
                        onChange={(e) =>
                          setResolutionNotes((prev) => ({
                            ...prev,
                            [div.id]: e.target.value,
                          }))
                        }
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          handleResolveDivergence(div.id, "RESOLVED")
                        }
                      >
                        Resolver
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          handleResolveDivergence(div.id, "WAIVED")
                        }
                      >
                        Dispensar
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {canFinalizeOrder && (
          <form
            onSubmit={handleFinalizeOrder}
            className="flex flex-wrap items-center gap-2 rounded border p-3 text-sm"
          >
            <input
              className="min-w-60 flex-1 rounded border px-2 py-1"
              placeholder={
                requiresFinalizeReason
                  ? "Justificativa para concluir o pedido"
                  : "Observação opcional de conclusão"
              }
              value={finalizeReason}
              onChange={(e) => setFinalizeReason(e.target.value)}
              minLength={requiresFinalizeReason ? 3 : undefined}
              required={requiresFinalizeReason}
            />
            <Button
              type="submit"
              disabled={
                busy ||
                (requiresFinalizeReason && finalizeReason.trim().length < 3)
              }
            >
              {requiresFinalizeReason
                ? "Concluir pedido com justificativa"
                : "Concluir pedido"}
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
