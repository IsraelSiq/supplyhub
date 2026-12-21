"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  control,
  dateTime,
  errorText,
  requestJson,
} from "@/modules/rfq/client";
import type { readFiscalReconciliation } from "./fiscal";

type Report = Omit<
  Awaited<ReturnType<typeof readFiscalReconciliation>>,
  "decisions"
> & {
  decisions: (Omit<
    Awaited<ReturnType<typeof readFiscalReconciliation>>["decisions"][number],
    "createdAt"
  > & {
    createdAt: string;
  })[];
};

const fieldLabels = {
  quantity: "Quantidade",
  unitPrice: "Preço unitário (R$)",
  total: "Total (R$)",
  unmatchedLine: "Linha sem correspondência",
};
const decisionLabels = {
  CONFIRMED: "Confirmada",
  DIVERGENT: "Divergência registrada",
  RESOLVED: "Divergência resolvida",
};
const fields = [
  ["description", "Descrição", 120],
  ["unit", "Unidade", 32],
  ["quantity", "Quantidade", 16],
  ["unitPrice", "Preço unitário (R$)", 24],
  ["total", "Total (R$)", 16],
] as const;

export function FiscalReconciliationPanel({
  orderId,
  side,
  report,
  attachments,
}: {
  orderId: string;
  side: "buyer" | "supplier";
  report: Report;
  attachments: { id: string; label: string | null }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [lineCount, setLineCount] = useState(1);
  const [attachmentType, setAttachmentType] = useState("NFE");
  const root = `/api/orders/${orderId}/reconciliation`;
  const url = `${root}?side=${side}`;
  const last = report.decisions[0];
  const openDivergence = last?.decision === "DIVERGENT";
  const complete =
    report.documentIds.length > 0 &&
    report.receiptIds.length > 0 &&
    !report.documents.some(({ scanStatus }) => scanStatus === "PENDING");
  const hasDifference = report.comparison.some(({ different }) => different);
  const decision = openDivergence
    ? report.canResolve
      ? "RESOLVED"
      : null
    : report.canDecide && last?.revision !== report.revision
      ? hasDifference
        ? "DIVERGENT"
        : "CONFIRMED"
      : null;
  const available = attachments.filter(
    ({ id }) =>
      !report.documents.some(({ attachmentId }) => attachmentId === id),
  );

  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await operation();
      router.refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function uploadXml(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("xml");
    if (!(file instanceof File) || !file.size) return;
    void run(async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/xml",
          "X-Attachment-Name": encodeURIComponent(file.name),
        },
        body: file,
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error ?? "Não foi possível importar o XML.");
      }
      form.reset();
    });
  }

  function linkAttachment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      await requestJson(url, "POST", {
        attachmentId: data.get("attachmentId"),
        documentType: attachmentType,
        fields: {
          reference: data.get("reference"),
          total: data.get("invoiceTotal"),
          items: Array.from({ length: lineCount }, (_, index) => ({
            line: String(index + 1),
            ...Object.fromEntries(
              fields.map(([field]) => {
                const value = String(data.get(`${index}:${field}`)).trim();
                return [
                  field,
                  field === "description" || field === "unit"
                    ? value
                    : value.replace(",", "."),
                ];
              }),
            ),
          })),
        },
      });
      form.reset();
      setLineCount(1);
      setAttachmentType("NFE");
    });
  }

  function saveDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await requestJson(url, "PATCH", {
        revision: report.revision,
        decision,
        reason,
      });
      setReason("");
    });
  }

  return (
    <section className="space-y-4 border-t pt-4 print:hidden">
      <h3 className="font-semibold">Conciliação fiscal</h3>
      <p className="text-sm text-muted-foreground">
        Conferência documental, sem validação jurídica na SEFAZ. A conciliação
        não altera o pedido, o recebimento nem os documentos.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {report.canUpload && (
        <form onSubmit={uploadXml} className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="block">XML de NF-e (até 1 MB)</span>
            <input
              name="xml"
              type="file"
              accept=".xml,application/xml,text/xml"
              required
              className={control}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Importar XML
          </Button>
        </form>
      )}
      {report.canUpload && available.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm font-medium">
            Vincular nota fiscal anexada
          </summary>
          <form onSubmit={linkAttachment} className="space-y-2">
            <label className="block text-sm">
              Anexo
              <select name="attachmentId" required className={control}>
                {available.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label ?? id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Tipo de documento
              <select
                value={attachmentType}
                onChange={(event) => setAttachmentType(event.target.value)}
                className={control}
              >
                <option value="NFE">NF-e</option>
                <option value="OTHER">Outro documento fiscal</option>
              </select>
            </label>
            <label className="block text-sm">
              {attachmentType === "NFE"
                ? "Chave de acesso da NF-e (44 dígitos)"
                : "Referência do documento"}
              <input
                name="reference"
                required
                maxLength={attachmentType === "NFE" ? undefined : 64}
                pattern={attachmentType === "NFE" ? "[0-9]{44}" : undefined}
                inputMode={attachmentType === "NFE" ? "numeric" : undefined}
                onInput={(event) => {
                  if (attachmentType === "NFE") {
                    const input = event.currentTarget;
                    const key = input.value.replace(/\s+/g, "");
                    if (input.value !== key) input.value = key;
                  }
                }}
                className={control}
              />
            </label>
            <label className="block text-sm">
              Total da nota (R$)
              <input
                name="invoiceTotal"
                required
                maxLength={16}
                inputMode="decimal"
                onInput={(event) => {
                  event.currentTarget.value = event.currentTarget.value.replace(
                    ",",
                    ".",
                  );
                }}
                className={control}
              />
            </label>
            {Array.from({ length: lineCount }, (_, index) => (
              <fieldset
                key={index}
                className="grid gap-2 rounded-md border p-2 sm:grid-cols-3"
              >
                <legend className="px-1 text-sm">Linha {index + 1}</legend>
                {fields.map(([field, label, maxLength]) => (
                  <label key={field} className="text-sm">
                    {label}
                    <input
                      name={`${index}:${field}`}
                      required
                      maxLength={maxLength}
                      inputMode={
                        field === "description" || field === "unit"
                          ? undefined
                          : "decimal"
                      }
                      className={control}
                    />
                  </label>
                ))}
              </fieldset>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || lineCount >= 990}
                onClick={() => setLineCount(lineCount + 1)}
              >
                Adicionar linha
              </Button>
              {lineCount > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setLineCount(lineCount - 1)}
                >
                  Remover última linha
                </Button>
              )}
              <Button type="submit" disabled={busy}>
                Vincular documento
              </Button>
            </div>
          </form>
        </details>
      )}
      {report.documents.length ? (
        <ul className="list-inside list-disc space-y-1 text-sm">
          {report.documents.map((document) => (
            <li key={document.id} className="break-all">
              {document.reference && `${document.reference} · `}
              {document.source === "NFE_XML"
                ? "XML de NF-e"
                : "Anexo com dados informados"}
              {document.scanStatus === "CLEAN" ? (
                <>
                  {" "}
                  ·{" "}
                  <a
                    className="underline"
                    href={
                      document.source === "NFE_XML"
                        ? `${root}/documents/${document.id}?side=${side}`
                        : `/api/orders/${orderId}/attachments/${document.attachmentId}?side=${side}`
                    }
                  >
                    Baixar documento
                  </a>
                </>
              ) : document.scanStatus === "PENDING" ? (
                " · Inspeção pendente"
              ) : (
                " · Arquivo rejeitado"
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Nenhum documento fiscal cadastrado.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Somamos os recebimentos vigentes e os documentos liberados. Associamos
        itens apenas por descrição e unidade únicas no pedido. O total recebido
        é estimado pelo preço original e não inclui frete ou tributos.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted">
            <tr>
              {[
                "Item",
                "Campo",
                "Pedido (snapshot)",
                "Recebimento aceito",
                "Documento fiscal",
                "Comparação",
              ].map((label) => (
                <th scope="col" key={label} className="p-2">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.comparison.map((row, index) => (
              <tr key={index} className="border-b">
                <th scope="row" className="p-2 font-medium">
                  {row.item}
                </th>
                <td className="p-2">{fieldLabels[row.field]}</td>
                <td className="p-2">{row.order ?? "—"}</td>
                <td className="p-2">{row.receipt ?? "—"}</td>
                <td className="p-2">{row.fiscal ?? "—"}</td>
                <td className="p-2">{row.different ? "Diferença" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!complete && (
        <p className="text-sm">
          Para decidir, esta conferência exige recebimento e documento fiscal
          liberado, sem inspeções pendentes.
        </p>
      )}
      {complete && decision && (
        <form onSubmit={saveDecision} className="space-y-2">
          <label className="block text-sm">
            Motivo da decisão
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              minLength={3}
              maxLength={2000}
              required
              className={control}
            />
          </label>
          <Button type="submit" disabled={busy}>
            {
              {
                CONFIRMED: "Confirmar conciliação",
                DIVERGENT: "Registrar divergência",
                RESOLVED: "Resolver divergência",
              }[decision]
            }
          </Button>
        </form>
      )}
      {report.decisions.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm font-medium">
            Histórico de decisões
          </summary>
          <ul className="space-y-2 text-sm">
            {report.decisions.map((record) => (
              <li key={record.id}>
                <strong>{decisionLabels[record.decision]}</strong> ·{" "}
                {record.actor} · {dateTime(record.createdAt)}
                {record.revision !== report.revision &&
                  " · Comparação anterior"}
                <p className="whitespace-pre-wrap break-words">
                  {record.reason}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
