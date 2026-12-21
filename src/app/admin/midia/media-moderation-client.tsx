"use client";

import { useState } from "react";
import {
  CheckCircle2,
  FileText,
  Globe,
  ImageOff,
  Trash2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  PRODUCT_MEDIA_REVIEW_STATUS_LABELS,
  PRODUCT_MEDIA_SCOPE_LABELS,
  type ProductMediaReviewStatus,
  type ProductMediaScope,
} from "@/modules/catalog/media-schemas";

export type AdminMediaItem = {
  id: string;
  productId: string;
  productName?: string;
  organizationId: string;
  organizationName?: string;
  scope: ProductMediaScope;
  sourceType: "UPLOAD" | "AUTHORIZED_URL";
  mime: string;
  mediaKind: "IMAGE" | "DOCUMENT";
  sortOrder: number;
  altText: string;
  provenance: string;
  license: string;
  reviewStatus: ProductMediaReviewStatus;
  reviewNote: string | null;
  sizeBytes: number | null;
  contentUrl: string | null;
  reviewedByName?: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type FilterStatus = "ALL" | ProductMediaReviewStatus;

export function MediaModerationClient({
  initialItems,
}: {
  initialItems: AdminMediaItem[];
}) {
  const [items, setItems] = useState<AdminMediaItem[]>(initialItems);
  const [filter, setFilter] = useState<FilterStatus>("PENDING");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    message: string;
  } | null>(null);

  const visible =
    filter === "ALL"
      ? items
      : items.filter((item) => item.reviewStatus === filter);

  async function moderate(
    item: AdminMediaItem,
    reviewStatus: ProductMediaReviewStatus,
    scope?: ProductMediaScope,
  ) {
    setFeedback(null);
    const reviewNote = notes[item.id]?.trim() || "";
    if (
      (reviewStatus === "REJECTED" || reviewStatus === "REMOVED") &&
      reviewNote.length < 3
    ) {
      setFeedback({
        type: "error",
        message:
          "Informe um motivo (mínimo 3 caracteres) para rejeitar ou remover a mídia.",
      });
      return;
    }

    setBusyId(item.id);
    try {
      const response = await fetch(`/api/admin/product-media/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reviewStatus,
          ...(scope ? { scope } : {}),
          ...(reviewNote ? { reviewNote } : {}),
        }),
      });
      const data = (await response.json()) as {
        media?: Partial<AdminMediaItem>;
        error?: { message?: string };
      };
      if (!response.ok || !data.media) {
        setFeedback({
          type: "error",
          message: data.error?.message ?? "Não foi possível moderar a mídia.",
        });
        return;
      }

      setItems((prev) =>
        prev.map((current) =>
          current.id === item.id
            ? {
                ...current,
                reviewStatus: data.media?.reviewStatus ?? current.reviewStatus,
                scope: data.media?.scope ?? current.scope,
                reviewNote:
                  data.media?.reviewNote !== undefined
                    ? data.media.reviewNote
                    : current.reviewNote,
                contentUrl:
                  data.media?.contentUrl !== undefined
                    ? data.media.contentUrl
                    : current.contentUrl,
              }
            : current,
        ),
      );
      setFeedback({
        type: "ok",
        message: `Mídia atualizada para ${PRODUCT_MEDIA_REVIEW_STATUS_LABELS[reviewStatus]}.`,
      });
    } catch {
      setFeedback({
        type: "error",
        message: "Erro de conexão ao salvar moderação.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">
          Moderação de mídia de produtos
        </h1>
        <p className="text-sm text-muted-foreground">
          Revise imagens e fichas técnicas enviadas por empresas, valide
          proveniência e licença, promova conteúdo ao catálogo global ou remova
          arquivos impróprios.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["PENDING", "Em revisão"],
            ["APPROVED", "Aprovadas"],
            ["REJECTED", "Rejeitadas"],
            ["REMOVED", "Removidas"],
            ["ALL", "Todas"],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={filter === key ? "default" : "outline"}
            onClick={() => setFilter(key)}
          >
            {label} (
            {key === "ALL"
              ? items.length
              : items.filter((i) => i.reviewStatus === key).length}
            )
          </Button>
        ))}
      </div>

      {feedback && (
        <p
          role="status"
          className={`rounded-md px-3 py-2 text-sm ${
            feedback.type === "ok"
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "bg-destructive/10 text-destructive"
          }`}
        >
          {feedback.message}
        </p>
      )}

      {visible.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Nenhum item de mídia neste filtro.
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-4">
          {visible.map((item) => (
            <li key={item.id}>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">
                        {item.productName ?? item.productId}
                      </CardTitle>
                      <CardDescription>
                        Empresa: {item.organizationName ?? item.organizationId}{" "}
                        · Origem: {item.provenance} · Licença: {item.license}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline">
                        {PRODUCT_MEDIA_SCOPE_LABELS[item.scope]}
                      </Badge>
                      <Badge
                        variant={
                          item.reviewStatus === "APPROVED"
                            ? "default"
                            : item.reviewStatus === "REJECTED" ||
                                item.reviewStatus === "REMOVED"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {PRODUCT_MEDIA_REVIEW_STATUS_LABELS[item.reviewStatus]}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="flex h-24 w-32 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
                      {item.mediaKind === "IMAGE" && item.contentUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={item.contentUrl}
                          alt={item.altText}
                          className="h-full w-full object-contain"
                        />
                      ) : item.mediaKind === "DOCUMENT" && item.contentUrl ? (
                        <a
                          href={
                            item.sourceType === "UPLOAD"
                              ? `${item.contentUrl}?download=1`
                              : item.contentUrl
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className={buttonVariants({
                            variant: "ghost",
                            size: "sm",
                          })}
                        >
                          <FileText className="size-4" aria-hidden />
                          PDF
                        </a>
                      ) : (
                        <ImageOff
                          className="size-5 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                      <p>
                        <strong>Texto alternativo:</strong> {item.altText}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Tipo: {item.mime} · Fonte: {item.sourceType} · Ordem:{" "}
                        {item.sortOrder}
                      </p>
                      {item.reviewNote && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                          Última nota: {item.reviewNote}
                        </p>
                      )}
                    </div>
                  </div>

                  {item.reviewStatus !== "REMOVED" && (
                    <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                      <Input
                        aria-label={`Motivo da moderação para ${item.altText}`}
                        placeholder="Nota ou motivo (obrigatório para rejeitar/remover)"
                        value={notes[item.id] ?? ""}
                        onChange={(e) =>
                          setNotes((prev) => ({
                            ...prev,
                            [item.id]: e.target.value,
                          }))
                        }
                        className="max-w-sm"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === item.id}
                        onClick={() =>
                          void moderate(item, "APPROVED", "GLOBAL")
                        }
                      >
                        <Globe className="size-3.5" aria-hidden />
                        Aprovar global
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === item.id}
                        onClick={() =>
                          void moderate(item, "APPROVED", "TENANT")
                        }
                      >
                        <CheckCircle2 className="size-3.5" aria-hidden />
                        Aprovar tenant
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === item.id}
                        onClick={() => void moderate(item, "REJECTED")}
                      >
                        <XCircle className="size-3.5" aria-hidden />
                        Rejeitar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={busyId === item.id}
                        onClick={() => void moderate(item, "REMOVED")}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        Remover arquivo
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
