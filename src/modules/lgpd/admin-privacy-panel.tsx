"use client";

import { useState } from "react";
import type { AdminLgpdRequestRow } from "./index";

type Props = {
  initialRequests: AdminLgpdRequestRow[];
};

export function AdminPrivacyPanel({ initialRequests }: Props) {
  const [requests, setRequests] =
    useState<AdminLgpdRequestRow[]>(initialRequests);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function updateStatus(
    id: string,
    status: "IN_PROGRESS" | "COMPLETED" | "REJECTED",
  ) {
    const resolutionNote = (notes[id] ?? "").trim();
    if (resolutionNote.length < 3) {
      setError("Informe uma nota de resolução com pelo menos 3 caracteres.");
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/lgpd/requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, resolutionNote }),
      });
      const data = (await response.json()) as {
        request?: AdminLgpdRequestRow;
        error?: string;
      };
      if (!response.ok || !data.request) {
        setError(data.error ?? "Não foi possível atualizar a solicitação.");
        return;
      }
      setRequests((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, ...data.request! } : item,
        ),
      );
    } catch {
      setError("Falha de comunicação ao atualizar a solicitação.");
    } finally {
      setBusyId(null);
    }
  }

  async function executeAnonymization(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/lgpd/requests/${id}/anonymize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const data = (await response.json()) as {
        request?: AdminLgpdRequestRow;
        error?: string;
      };
      if (!response.ok || !data.request) {
        setError(data.error ?? "Não foi possível executar a anonimização.");
        return;
      }
      setRequests((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, ...data.request!, overdue: false } : item,
        ),
      );
    } catch {
      setError("Falha de comunicação ao executar a anonimização.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-2xl font-semibold">
          Solicitações LGPD (Administração)
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Acompanhe prazos, status e resoluções das solicitações de titulares e
          organizações.
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {requests.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border p-6 text-sm">
          Nenhuma solicitação LGPD registrada.
        </p>
      ) : (
        <div className="space-y-4">
          {requests.map((item) => (
            <article
              key={item.id}
              className="space-y-3 rounded-xl border p-4 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{item.organizationName}</span> ·{" "}
                  <span>{item.requesterName}</span> ·{" "}
                  <span className="font-mono text-xs">
                    {item.type} ({item.scope})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {item.overdue && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
                      Prazo vencido
                    </span>
                  )}
                  <span className="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
                    {item.status}
                  </span>
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                Protocolo: {item.id} · Prazo:{" "}
                {new Date(item.dueAt).toLocaleDateString("pt-BR")}
              </p>
              {item.reason && <p>Motivo: {item.reason}</p>}
              {item.resolutionNote && (
                <p className="text-muted-foreground">
                  Resolução: {item.resolutionNote}
                </p>
              )}
              {(item.status === "OPEN" || item.status === "IN_PROGRESS") && (
                <div className="space-y-2 pt-2">
                  <input
                    type="text"
                    value={notes[item.id] ?? ""}
                    onChange={(e) =>
                      setNotes((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    placeholder="Nota de resolução ou justificativa..."
                    className="w-full rounded-lg border px-3 py-1.5 text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => updateStatus(item.id, "IN_PROGRESS")}
                      className="hover:bg-muted rounded-lg border px-3 py-1 text-xs"
                    >
                      Em análise
                    </button>
                    {item.type === "ANONYMIZATION" ? (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => executeAnonymization(item.id)}
                        className="bg-primary text-primary-foreground rounded-lg px-3 py-1 text-xs"
                      >
                        Executar anonimização
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => updateStatus(item.id, "COMPLETED")}
                        className="bg-primary text-primary-foreground rounded-lg px-3 py-1 text-xs"
                      >
                        Concluir
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => updateStatus(item.id, "REJECTED")}
                      className="rounded-lg border border-red-600 px-3 py-1 text-xs text-red-700"
                    >
                      Recusar
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
