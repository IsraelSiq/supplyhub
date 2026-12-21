"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  control,
  dateTime,
  errorText,
  money,
  panel,
  requestJson,
} from "./client";
import type { readNegotiation } from "./negotiation";

type Thread = Awaited<ReturnType<typeof readNegotiation>>;
type Attachment = Thread["attachments"][number];

const statusLabels = {
  PENDING: "Pendente",
  ACCEPTED: "Aceita",
  REJECTED: "Rejeitada",
  EXPIRED: "Expirada",
};

export function NegotiationCenter({
  rfqId,
  inviteId,
  suppliers,
}: {
  rfqId: string;
  inviteId: string;
  suppliers?: { id: string; label: string }[];
}) {
  const [selection, setSelection] = useState(inviteId);
  return (
    <section id="negociacao" className={`${panel} space-y-4`}>
      <h2 className="text-xl font-semibold">Central de negociação</h2>
      {suppliers && (
        <label className="block">
          Fornecedor
          <select
            className={control}
            value={selection}
            onChange={(event) => setSelection(event.target.value)}
          >
            {suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <NegotiationThread
        key={selection}
        endpoint={`/api/rfqs/${rfqId}/negotiation/${selection}`}
      />
    </section>
  );
}

function NegotiationThread({ endpoint }: { endpoint: string }) {
  const [thread, setThread] = useState<Thread>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    requestJson<Thread>(endpoint)
      .then((data) => {
        if (!cancelled) setThread(data);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorText(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  async function run(action: () => Promise<void>, refresh = true) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (refresh) setThread(await requestJson<Thread>(endpoint));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(false);
    }
  }

  function write(form: HTMLFormElement, input: unknown) {
    void run(async () => {
      await requestJson(endpoint, "POST", input);
      form.reset();
    });
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const file = values.get("file");
    if (!(file instanceof File) || !file.size) return;
    const target = values.get("target");
    const url = `${endpoint}/attachments${target ? `?eventId=${encodeURIComponent(String(target))}` : ""}`;
    void run(async () => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "x-attachment-name": encodeURIComponent(file.name) },
        body: file,
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Não foi possível enviar o anexo.");
      if (result.scanStatus === "PENDING")
        setNotice("O arquivo foi recebido e está em quarentena.");
      else setNotice("Anexo enviado.");
      form.reset();
    });
  }

  function renderAttachments(attachments: Attachment[]) {
    if (!attachments.length) return null;
    return (
      <ul className="space-y-1">
        {attachments.map((attachment) => (
          <li key={attachment.id}>
            {attachment.mime} · {dateTime(attachment.createdAt)}{" "}
            {attachment.available ? (
              <button
                type="button"
                className="underline"
                disabled={pending}
                onClick={() => {
                  void run(async () => {
                    const { url } = await requestJson<{ url: string }>(
                      `${endpoint}/attachments/${attachment.id}`,
                      "POST",
                    );
                    window.location.assign(url);
                  }, false);
                }}
              >
                Baixar anexo
              </button>
            ) : attachment.scanStatus === "PENDING" ? (
              "Em quarentena"
            ) : (
              "Indisponível"
            )}
          </li>
        ))}
      </ul>
    );
  }

  if (!thread)
    return (
      <p role={error ? "alert" : "status"}>
        {error || "Carregando negociação…"}
      </p>
    );

  const targets = thread.events.filter(
    ({ kind }) => kind === "MESSAGE" || kind === "PROPOSAL",
  );
  return (
    <div className="space-y-4">
      <p>Negociação privada com {thread.counterpart}.</p>
      <p className="text-sm text-muted-foreground">
        As contrapropostas preservam a proposta original. O fechamento do pedido
        continua no fluxo de cotação.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!thread.events.length && <p>Não há mensagens nem contrapropostas.</p>}
      <ol className="space-y-3">
        {thread.events.map((event) => {
          const decided = thread.events.find(
            ({ id }) => id === event.proposalId,
          );
          return (
            <li key={event.id} className="space-y-1 rounded-lg border p-3">
              <p className="text-sm">
                {event.actorName} · {dateTime(event.createdAt)}
              </p>
              {event.message && (
                <p className="whitespace-pre-wrap break-words">
                  {event.message}
                </p>
              )}
              {event.terms && event.status && event.validUntil && (
                <>
                  <p className="font-semibold">
                    Contraproposta v{event.version} ·{" "}
                    {statusLabels[event.status]}
                  </p>
                  <p>
                    {money(event.terms.totalCents)} · Entrega em{" "}
                    {event.terms.deliveryDays} dia(s)
                  </p>
                  <p>Válida até {dateTime(event.validUntil)}</p>
                  <p className="whitespace-pre-wrap break-words">
                    {event.terms.conditions}
                  </p>
                  {thread.canWrite &&
                    !event.own &&
                    event.status === "PENDING" && (
                      <div className="flex gap-3">
                        {(["ACCEPTED", "REJECTED"] as const).map((kind) => (
                          <button
                            key={kind}
                            className="underline"
                            disabled={pending}
                            onClick={() =>
                              void run(async () => {
                                await requestJson(endpoint, "POST", {
                                  kind,
                                  proposalId: event.id,
                                });
                              })
                            }
                          >
                            {kind === "ACCEPTED"
                              ? "Aceitar versão"
                              : "Rejeitar versão"}
                          </button>
                        ))}
                      </div>
                    )}
                </>
              )}
              {decided &&
                (event.kind === "ACCEPTED" || event.kind === "REJECTED") && (
                  <p>
                    Contraproposta v{decided.version}:{" "}
                    {statusLabels[event.kind]}
                  </p>
                )}
              {renderAttachments(
                thread.attachments.filter(
                  ({ eventId }) => eventId === event.id,
                ),
              )}
            </li>
          );
        })}
      </ol>
      {renderAttachments(thread.attachments.filter(({ eventId }) => !eventId))}
      {thread.canWrite ? (
        <fieldset disabled={pending} className="space-y-4">
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              write(event.currentTarget, {
                kind: "MESSAGE",
                message: new FormData(event.currentTarget).get("message"),
              });
            }}
          >
            <label className="block">
              Mensagem
              <textarea
                className={control}
                name="message"
                required
                maxLength={4000}
              />
            </label>
            <button className="underline" type="submit">
              Enviar mensagem
            </button>
          </form>
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              write(event.currentTarget, {
                kind: "PROPOSAL",
                terms: {
                  totalCents: Math.round(Number(values.get("total")) * 100),
                  deliveryDays: Number(values.get("deliveryDays")),
                  conditions: values.get("conditions"),
                },
              });
            }}
          >
            <h3 className="font-semibold">
              Nova contraproposta (validade de 72 h)
            </h3>
            <label className="block">
              Valor total (R$)
              <input
                className={control}
                name="total"
                type="number"
                min="0.01"
                max="21474836.47"
                step="0.01"
                required
              />
            </label>
            <label className="block">
              Prazo de entrega (dias)
              <input
                className={control}
                name="deliveryDays"
                type="number"
                min="0"
                max="3650"
                required
              />
            </label>
            <label className="block">
              Condições
              <textarea
                className={control}
                name="conditions"
                required
                maxLength={4000}
              />
            </label>
            <button className="underline" type="submit">
              Enviar nova versão
            </button>
          </form>
          <form className="space-y-2" onSubmit={upload}>
            <label className="block">
              Vincular anexo a
              <select className={control} name="target">
                <option value="">Cotação</option>
                {targets.map((event, index) => {
                  const preview = event.message?.replace(/\s+/g, " ") ?? "";
                  return (
                    <option key={event.id} value={event.id}>
                      {event.kind === "MESSAGE"
                        ? `Mensagem #${index + 1} · ${event.actorName}: ${preview.slice(0, 60)}${preview.length > 60 ? "…" : ""}`
                        : `Contraproposta v${event.version}`}{" "}
                      · {dateTime(event.createdAt)}
                    </option>
                  );
                })}
              </select>
            </label>
            <label className="block">
              Arquivo privado (PDF, PNG, JPG ou WEBP; até 10 MiB)
              <input
                className={control}
                type="file"
                name="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                required
              />
            </label>
            <button className="underline" type="submit">
              Enviar anexo
            </button>
          </form>
        </fieldset>
      ) : (
        <p>Esta negociação está disponível somente para leitura.</p>
      )}
    </div>
  );
}
