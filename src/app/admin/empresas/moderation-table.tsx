"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  ModerationRow,
  OrganizationStatus,
  VerificationStatus,
} from "@/modules/admin/moderation";

const STATUS_LABELS: Record<OrganizationStatus, string> = {
  PENDING: "Aguardando moderação",
  ACTIVE: "Ativa",
  SUSPENDED: "Suspensa",
};

const TONE_CLASSES: Record<VerificationStatus["tone"], string> = {
  success: "bg-emerald-100 text-emerald-800",
  warning: "bg-amber-100 text-amber-900",
  danger: "bg-destructive/10 text-destructive",
  neutral: "bg-muted text-muted-foreground",
};

function formatCnpj(cnpj: string) {
  return cnpj.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5",
  );
}

function kindLabel(row: ModerationRow) {
  if (row.isBuyer && row.isSupplier) return "Híbrida";
  return row.isSupplier ? "Fornecedora" : "Compradora";
}

export function ModerationTable({
  rows,
  currentOrganizationId,
}: {
  rows: ModerationRow[];
  currentOrganizationId: string;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [reviewedProfileVersions, setReviewedProfileVersions] = useState<
    Record<string, string>
  >({});

  function markProfileReviewed(row: ModerationRow) {
    const version = row.publicProfileUpdatedAt;
    if (!version) return;
    setReviewedProfileVersions((current) => ({
      ...current,
      [row.id]: version,
    }));
  }

  function clearProfileReview(row: ModerationRow) {
    setReviewedProfileVersions((current) => {
      const next = { ...current };
      delete next[row.id];
      return next;
    });
  }

  function openProfilePreview(row: ModerationRow) {
    if (!row.publicProfileSlug) return;
    markProfileReviewed(row);
    window.open(`/vitrine/${row.publicProfileSlug}?preview=1`, "_blank");
  }

  async function moderate(row: ModerationRow, status: "ACTIVE" | "SUSPENDED") {
    let reason: string | undefined;
    if (status === "SUSPENDED") {
      const answer = window.prompt(
        `Motivo da suspensão de ${row.tradeName || row.legalName} (opcional):`,
      );
      if (answer === null) return;
      reason = answer.trim() || undefined;
    }
    setPendingId(row.id);
    setFeedback(null);
    try {
      const response = await fetch(`/api/admin/organizations/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ...(reason && { reason }) }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedback({
          type: "error",
          message: data?.error ?? "Não foi possível atualizar a empresa.",
        });
        return;
      }
      setFeedback({
        type: "success",
        message: `${row.tradeName || row.legalName}: ${STATUS_LABELS[status].toLowerCase()}.`,
      });
      router.refresh();
    } catch {
      setFeedback({ type: "error", message: "Falha de rede ao moderar." });
    } finally {
      setPendingId(null);
    }
  }

  async function moderateProfile(
    row: ModerationRow,
    status: "APPROVED" | "REJECTED",
  ) {
    let reason: string | undefined;
    if (status === "REJECTED") {
      const answer = window.prompt(
        `Motivo da recusa da vitrine de ${row.tradeName || row.legalName}:`,
      );
      if (answer === null) return;
      reason = answer.trim() || undefined;
    }
    setPendingId(row.id);
    setFeedback(null);
    try {
      const response = await fetch(`/api/admin/supplier-profiles/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          expectedUpdatedAt: row.publicProfileUpdatedAt,
          ...(reason && { reason }),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setFeedback({
          type: "error",
          message: data?.error ?? "Não foi possível moderar a vitrine.",
        });
        if (response.status === 409) {
          clearProfileReview(row);
          router.refresh();
        }
        return;
      }
      setFeedback({
        type: "success",
        message: `Vitrine de ${row.tradeName || row.legalName}: ${
          status === "APPROVED" ? "aprovada" : "recusada"
        }.`,
      });
      router.refresh();
    } catch {
      setFeedback({ type: "error", message: "Falha de rede ao moderar." });
    } finally {
      setPendingId(null);
    }
  }

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border p-6 text-sm text-muted-foreground">
        Nenhuma empresa encontrada com esses filtros.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {feedback && (
        <p
          role={feedback.type === "error" ? "alert" : "status"}
          className={
            feedback.type === "error"
              ? "rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
              : "rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"
          }
        >
          {feedback.message}
        </p>
      )}
      <p
        id="moderation-scroll-help"
        className="text-sm text-muted-foreground lg:hidden"
      >
        Deslize a tabela para o lado para ver as ações de cada empresa.
      </p>
      <div
        role="region"
        aria-label="Empresas para moderação"
        aria-describedby="moderation-scroll-help"
        tabIndex={0}
        className="overflow-x-auto rounded-xl border focus-visible:ring-2 focus-visible:ring-ring"
      >
        <table className="w-full min-w-3xl text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground uppercase">
            <tr>
              <th className="px-3 py-2">Empresa</th>
              <th className="px-3 py-2">Perfil</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Verificação</th>
              <th className="px-3 py-2">Vitrine pública</th>
              <th className="px-3 py-2">Atividade</th>
              <th className="px-3 py-2 text-right">Ações</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const busy = pendingId === row.id;
              const own = row.id === currentOrganizationId;
              const profileReviewed =
                reviewedProfileVersions[row.id] === row.publicProfileUpdatedAt;
              const docs = row.documents;
              const docTotal =
                docs.PENDING + docs.APPROVED + docs.REJECTED + docs.EXPIRED;
              return (
                <tr key={row.id} className="border-t align-top">
                  <td className="px-3 py-2 wrap-anywhere">
                    <p className="font-medium">
                      {row.tradeName || row.legalName}
                    </p>
                    <p className="text-muted-foreground">
                      {row.legalName} · {formatCnpj(row.cnpj)}
                    </p>
                    <p className="text-muted-foreground">
                      {[row.city, row.state].filter(Boolean).join("/") ||
                        "Sem endereço"}
                      {row.email && ` · ${row.email}`}
                    </p>
                  </td>
                  <td className="px-3 py-2">{kindLabel(row)}</td>
                  <td className="px-3 py-2">
                    <Badge
                      variant={
                        row.status === "ACTIVE"
                          ? "secondary"
                          : row.status === "SUSPENDED"
                            ? "destructive"
                            : "outline"
                      }
                    >
                      {STATUS_LABELS[row.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[row.verification.tone]}`}
                    >
                      {row.verification.label}
                    </span>
                    <p className="pt-1 text-xs text-muted-foreground">
                      {docTotal === 0
                        ? "Nenhum documento enviado"
                        : `${docs.APPROVED} aprovados · ${docs.PENDING} em análise · ${docs.REJECTED + docs.EXPIRED} recusados/vencidos`}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    {row.publicProfileReviewStatus ? (
                      <div className="space-y-2">
                        <Badge
                          variant={
                            row.publicProfileReviewStatus === "APPROVED"
                              ? "secondary"
                              : row.publicProfileReviewStatus === "REJECTED"
                                ? "destructive"
                                : "outline"
                          }
                        >
                          {row.publicProfileReviewStatus === "APPROVED"
                            ? "Aprovada"
                            : row.publicProfileReviewStatus === "REJECTED"
                              ? "Recusada"
                              : "Em análise"}
                        </Badge>
                        {row.publicProfileSlug && (
                          <Button
                            type="button"
                            variant="link"
                            size="xs"
                            onClick={() => openProfilePreview(row)}
                            className="h-auto px-0 text-xs"
                          >
                            Revisar conteúdo
                          </Button>
                        )}
                        {!profileReviewed ? (
                          <p className="text-xs text-muted-foreground">
                            Abra a revisão do conteúdo para decidir.
                          </p>
                        ) : null}
                        <div className="flex gap-1">
                          {row.publicProfileReviewStatus !== "APPROVED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || !profileReviewed}
                              onClick={() => moderateProfile(row, "APPROVED")}
                            >
                              Aprovar
                            </Button>
                          )}
                          {row.publicProfileReviewStatus !== "REJECTED" && (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={busy || !profileReviewed}
                              onClick={() => moderateProfile(row, "REJECTED")}
                            >
                              Recusar
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Sem vitrine</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {row.members} {row.members === 1 ? "usuário" : "usuários"}
                    {row.isSupplier &&
                      ` · ${row.offers} ${row.offers === 1 ? "oferta" : "ofertas"}`}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      {row.status !== "ACTIVE" && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => moderate(row, "ACTIVE")}
                        >
                          {row.status === "PENDING" ? "Aprovar" : "Reativar"}
                        </Button>
                      )}
                      {row.status !== "SUSPENDED" && !own && (
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => moderate(row, "SUSPENDED")}
                        >
                          Suspender
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
