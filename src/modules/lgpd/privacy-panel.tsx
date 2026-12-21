"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type {
  DataInventoryEntry,
  LgpdRequestSummary,
  LgpdRetentionPolicy,
} from "./index";

type Props = {
  initialRequests: LgpdRequestSummary[];
  policy: LgpdRetentionPolicy;
  inventory: readonly DataInventoryEntry[];
  canManageOrganization: boolean;
  organizationName: string;
  currentUserId: string;
};

const TYPE_LABELS: Record<LgpdRequestSummary["type"], string> = {
  ACCESS: "Acesso aos dados",
  EXPORT: "Exportação (portabilidade)",
  CORRECTION: "Correção de dados",
  ANONYMIZATION: "Anonimização / exclusão",
};

const SCOPE_LABELS: Record<LgpdRequestSummary["scope"], string> = {
  USER: "Meu usuário",
  ORGANIZATION: "Organização",
};

const STATUS_LABELS: Record<LgpdRequestSummary["status"], string> = {
  OPEN: "Aberta",
  IN_PROGRESS: "Em análise",
  COMPLETED: "Concluída",
  REJECTED: "Recusada",
};

export function PrivacyPanel({
  initialRequests,
  policy,
  inventory,
  canManageOrganization,
  organizationName,
  currentUserId,
}: Props) {
  const router = useRouter();
  const [requests, setRequests] =
    useState<LgpdRequestSummary[]>(initialRequests);
  const [type, setType] = useState<LgpdRequestSummary["type"]>("EXPORT");
  const [scope, setScope] = useState<LgpdRequestSummary["scope"]>("USER");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/lgpd/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          scope: canManageOrganization ? scope : "USER",
          reason: reason.trim() || undefined,
        }),
      });
      const data = (await response.json()) as {
        request?: LgpdRequestSummary;
        error?: string;
      };
      if (!response.ok || !data.request) {
        setError(data.error ?? "Não foi possível registrar a solicitação.");
        return;
      }
      setRequests((prev) => [data.request!, ...prev]);
      setReason("");
      setNotice(
        data.request.type === "EXPORT"
          ? "Exportação gerada em storage privado e pronta para download."
          : "Solicitação LGPD registrada com protocolo e prazo de resposta.",
      );
    } catch {
      setError("Falha de comunicação ao registrar a solicitação.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAnonymize(requestId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/lgpd/requests/${requestId}/anonymize`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm: true }),
        },
      );
      const data = (await response.json()) as {
        request?: LgpdRequestSummary;
        sessionRevoked?: boolean;
        error?: string;
      };
      if (!response.ok || !data.request) {
        setError(data.error ?? "Não foi possível concluir a anonimização.");
        return;
      }
      const completed = data.request;
      const anonymizedUserId =
        completed.subjectUserId ?? completed.requesterUserId;
      const shouldEndSession =
        data.sessionRevoked ??
        (completed.scope === "ORGANIZATION" ||
          anonymizedUserId === currentUserId);

      if (shouldEndSession) {
        setRequests([]);
        setReason("");
        setSessionEnded(true);
        setNotice(
          "Anonimização concluída e sessão encerrada. Redirecionando para o login...",
        );
        router.replace("/login");
        router.refresh();
        return;
      }

      setRequests((prev) =>
        prev.map((item) => {
          if (item.id === requestId) return completed;
          if (
            item.scope === "USER" &&
            (item.subjectUserId ?? item.requesterUserId) === anonymizedUserId
          ) {
            return {
              ...item,
              exportAvailable: false,
              exportDownloadUrl: null,
              exportExpiresAt: completed.completedAt ?? item.exportExpiresAt,
            };
          }
          return item;
        }),
      );
      setNotice(
        "Anonimização concluída. Pedidos e snapshots fiscais foram preservados conforme retenção legal.",
      );
    } catch {
      setError("Falha de comunicação ao executar a anonimização.");
    } finally {
      setBusy(false);
    }
  }

  if (sessionEnded) {
    return (
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
        <section className="space-y-4 rounded-xl border p-6">
          <h1 className="text-2xl font-semibold">
            Anonimização concluída e sessão encerrada
          </h1>
          <p role="status" className="text-sm text-emerald-700">
            {notice ??
              "Anonimização concluída e sessão encerrada. Redirecionando para o login..."}
          </p>
          <p className="text-muted-foreground text-sm">
            Seus acessos e links de exportação anteriores foram invalidados.
            Pedidos e snapshots fiscais obrigatórios seguem preservados conforme
            retenção legal.
          </p>
          <div>
            <Link
              href="/login"
              className="bg-primary text-primary-foreground inline-block rounded-lg px-4 py-2 text-sm font-medium"
            >
              Ir para o login
            </Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">
            Privacidade e LGPD — {organizationName}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Solicite acesso, exportação em storage privado, correção ou
            anonimização de dados com rastreabilidade auditada.
          </p>
        </div>
        <Link
          href="/empresa"
          className="hover:bg-muted rounded-lg border px-3 py-1.5 text-sm"
        >
          Voltar para empresa
        </Link>
      </div>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs uppercase">
            Prazo de resposta
          </p>
          <p className="mt-1 text-xl font-semibold">
            {policy.responseDeadlineDays} dias
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            Prazo provisório configurável (Art. 19, II LGPD)
          </p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs uppercase">
            Pedidos e fiscais
          </p>
          <p className="mt-1 text-xl font-semibold">
            {policy.fiscalRetentionDays} dias
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            Snapshots e pedidos imutáveis (~5 anos)
          </p>
        </div>
        <div className="rounded-xl border p-4">
          <p className="text-muted-foreground text-xs uppercase">
            Trilha de auditoria
          </p>
          <p className="mt-1 text-xl font-semibold">
            {policy.auditRetentionDays} dias
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            Retenção imutável sem PII (~1 ano)
          </p>
        </div>
      </section>

      <section className="rounded-xl border p-6">
        <h2 className="text-lg font-medium">Nova solicitação LGPD</h2>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Tipo de solicitação</span>
              <select
                value={type}
                onChange={(e) =>
                  setType(e.target.value as LgpdRequestSummary["type"])
                }
                className="w-full rounded-lg border px-3 py-2"
              >
                <option value="EXPORT">Exportação de dados (JSON)</option>
                <option value="ACCESS">Acesso e confirmação</option>
                <option value="CORRECTION">Correção de dados</option>
                <option value="ANONYMIZATION">Anonimização / exclusão</option>
              </select>
            </label>

            <label className="block space-y-1 text-sm">
              <span className="font-medium">Escopo</span>
              <select
                value={canManageOrganization ? scope : "USER"}
                disabled={!canManageOrganization}
                onChange={(e) =>
                  setScope(e.target.value as LgpdRequestSummary["scope"])
                }
                className="w-full rounded-lg border px-3 py-2 disabled:opacity-60"
              >
                <option value="USER">Somente meu usuário</option>
                {canManageOrganization && (
                  <option value="ORGANIZATION">
                    Organização inteira (gestor)
                  </option>
                )}
              </select>
            </label>
          </div>

          <label className="block space-y-1 text-sm">
            <span className="font-medium">Observação (opcional)</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="Descreva o dado a corrigir ou o contexto da solicitação..."
              className="w-full rounded-lg border px-3 py-2"
            />
          </label>

          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-emerald-700">
              {notice}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60"
          >
            {busy ? "Processando..." : "Registrar solicitação"}
          </button>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Solicitações registradas</h2>
        {requests.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border p-6 text-sm">
            Nenhuma solicitação LGPD registrada até o momento.
          </p>
        ) : (
          <div className="space-y-3">
            {requests.map((item) => (
              <article
                key={item.id}
                className="space-y-2 rounded-xl border p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium">
                    {TYPE_LABELS[item.type]} · {SCOPE_LABELS[item.scope]}
                  </div>
                  <span className="bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium">
                    {STATUS_LABELS[item.status]}
                  </span>
                </div>
                <p className="text-muted-foreground text-xs">
                  Protocolo: {item.id} · Prazo:{" "}
                  {new Date(item.dueAt).toLocaleDateString("pt-BR")}
                </p>
                {item.reason && <p>{item.reason}</p>}
                {item.resolutionNote && (
                  <p className="text-muted-foreground">{item.resolutionNote}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  {item.exportAvailable && item.exportDownloadUrl && (
                    <a
                      href={item.exportDownloadUrl}
                      className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-medium"
                    >
                      Baixar exportação segura (JSON)
                    </a>
                  )}
                  {item.type === "ANONYMIZATION" &&
                    (item.status === "OPEN" ||
                      item.status === "IN_PROGRESS") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAnonymize(item.id)}
                        className="rounded-lg border border-red-600 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60"
                      >
                        Confirmar anonimização irreversível
                      </button>
                    )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">
          Inventário de dados e bases legais
        </h2>
        <div className="space-y-2">
          {inventory.map((entry) => (
            <div key={entry.category} className="rounded-xl border p-4 text-sm">
              <p className="font-medium">{entry.category}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                Base legal: {entry.legalBasis} · Finalidade: {entry.purpose}
              </p>
              <p className="text-muted-foreground mt-1 text-xs">
                Retenção: {entry.retentionRule}
              </p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
