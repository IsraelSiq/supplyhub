"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  FileText,
  Image as ImageIcon,
  Link2,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  PRODUCT_MEDIA_MIMES,
  PRODUCT_MEDIA_REVIEW_STATUS_LABELS,
  PRODUCT_MEDIA_SCOPE_LABELS,
  type ProductMediaMime,
  type ProductMediaReviewStatus,
  type ProductMediaScope,
} from "@/modules/catalog/media-schemas";

type ProductOption = {
  id: string;
  name: string;
  brand: string | null;
};

type MediaItem = {
  id: string;
  productId: string;
  organizationId: string;
  scope: ProductMediaScope;
  sourceType: "UPLOAD" | "AUTHORIZED_URL";
  mime: ProductMediaMime;
  mediaKind: "IMAGE" | "DOCUMENT";
  sortOrder: number;
  altText: string;
  provenance: string;
  license: string;
  reviewStatus: ProductMediaReviewStatus;
  reviewNote: string | null;
  contentUrl: string | null;
};

export function ProductMediaManager({
  products,
  organizationId,
  isPlatformAdmin = false,
}: {
  products: ProductOption[];
  organizationId: string;
  isPlatformAdmin?: boolean;
}) {
  const [selectedProductId, setSelectedProductId] = useState(
    products[0]?.id ?? "",
  );
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"UPLOAD" | "AUTHORIZED_URL">("UPLOAD");
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [externalUrl, setExternalUrl] = useState("");
  const [urlMime, setUrlMime] = useState<ProductMediaMime>("image/png");
  const [altText, setAltText] = useState("");
  const [provenance, setProvenance] = useState("");
  const [license, setLicense] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [scope, setScope] = useState<ProductMediaScope>(
    isPlatformAdmin ? "GLOBAL" : "TENANT",
  );
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    message: string;
  } | null>(null);

  const loadMedia = useCallback(async (productId: string) => {
    if (!productId) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`/api/products/${productId}/media`);
      const data = (await response.json()) as {
        items?: MediaItem[];
        error?: { message?: string };
      };
      if (!response.ok) {
        setFeedback({
          type: "error",
          message: data.error?.message ?? "Não foi possível carregar a mídia.",
        });
        return;
      }
      setItems(data.items ?? []);
    } catch {
      setFeedback({
        type: "error",
        message: "Erro de conexão ao carregar a mídia do produto.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMedia(selectedProductId);
  }, [loadMedia, selectedProductId]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedProductId) return;
    setFeedback(null);
    setSaving(true);
    try {
      let response: Response;
      if (mode === "UPLOAD") {
        if (!file) {
          setFeedback({
            type: "error",
            message: "Selecione um arquivo PNG, JPG, WEBP ou PDF (até 10 MiB).",
          });
          setSaving(false);
          return;
        }
        const formData = new FormData();
        formData.set("file", file);
        formData.set("altText", altText);
        formData.set("provenance", provenance);
        formData.set("license", license);
        formData.set("sortOrder", sortOrder || "0");
        if (isPlatformAdmin) {
          formData.set("scope", scope);
        }
        response = await fetch(`/api/products/${selectedProductId}/media`, {
          method: "POST",
          body: formData,
        });
      } else {
        response = await fetch(`/api/products/${selectedProductId}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            externalUrl,
            mime: urlMime,
            altText,
            provenance,
            license,
            sortOrder: Number(sortOrder || "0"),
            ...(isPlatformAdmin ? { scope } : {}),
          }),
        });
      }

      const data = (await response.json()) as {
        media?: MediaItem;
        error?: { message?: string };
      };
      if (!response.ok) {
        setFeedback({
          type: "error",
          message:
            data.error?.message ??
            "Não foi possível salvar a mídia do produto.",
        });
        return;
      }

      setFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setExternalUrl("");
      setAltText("");
      setProvenance("");
      setLicense("");
      setSortOrder("0");
      setFeedback({
        type: "ok",
        message:
          "Mídia enviada com sucesso. Itens de tenant ficam em revisão antes de publicação global.",
      });
      await loadMedia(selectedProductId);
    } catch {
      setFeedback({
        type: "error",
        message: "Erro de conexão ao enviar a mídia.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(mediaId: string) {
    if (!selectedProductId) return;
    setFeedback(null);
    const response = await fetch(
      `/api/products/${selectedProductId}/media/${mediaId}`,
      { method: "DELETE" },
    );
    if (!response.ok) {
      const data = (await response.json()) as { error?: { message?: string } };
      setFeedback({
        type: "error",
        message: data.error?.message ?? "Não foi possível remover a mídia.",
      });
      return;
    }
    setFeedback({ type: "ok", message: "Mídia removida com sucesso." });
    await loadMedia(selectedProductId);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <Card className="lg:col-span-5">
        <CardHeader>
          <CardTitle className="text-base">
            Adicionar mídia ao produto
          </CardTitle>
          <CardDescription>
            Envie imagens (PNG, JPG, WEBP) ou fichas técnicas (PDF) até 10 MiB
            para o storage privado, ou vincule uma URL HTTPS de fonte
            autorizada.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="media-product-select"
                className="text-sm font-medium"
              >
                Produto canônico
              </label>
              <select
                id="media-product-select"
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.brand ? ` (${p.brand})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "UPLOAD" ? "default" : "outline"}
                onClick={() => setMode("UPLOAD")}
              >
                <Upload className="size-3.5" aria-hidden />
                Upload privado
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === "AUTHORIZED_URL" ? "default" : "outline"}
                onClick={() => setMode("AUTHORIZED_URL")}
              >
                <Link2 className="size-3.5" aria-hidden />
                URL autorizada
              </Button>
            </div>

            {mode === "UPLOAD" ? (
              <div className="space-y-1.5">
                <label htmlFor="media-file" className="text-sm font-medium">
                  Arquivo (PNG, JPG, WEBP ou PDF · máx. 10 MiB)
                </label>
                <Input
                  ref={fileInputRef}
                  id="media-file"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label htmlFor="media-url" className="text-sm font-medium">
                    URL HTTPS autorizada
                  </label>
                  <Input
                    id="media-url"
                    type="url"
                    placeholder="https://cdn.supplyhub.com.br/produtos/foto.png"
                    value={externalUrl}
                    onChange={(e) => setExternalUrl(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="media-mime" className="text-sm font-medium">
                    Tipo MIME
                  </label>
                  <select
                    id="media-mime"
                    value={urlMime}
                    onChange={(e) =>
                      setUrlMime(e.target.value as ProductMediaMime)
                    }
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  >
                    {PRODUCT_MEDIA_MIMES.map((mime) => (
                      <option key={mime} value={mime}>
                        {mime}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="media-alt" className="text-sm font-medium">
                Texto alternativo (acessibilidade)
              </label>
              <Input
                id="media-alt"
                placeholder="Ex.: Embalagem frontal do produto 500ml"
                value={altText}
                onChange={(e) => setAltText(e.target.value)}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="media-provenance"
                  className="text-sm font-medium"
                >
                  Origem / Proveniência
                </label>
                <Input
                  id="media-provenance"
                  placeholder="Ex.: Catálogo oficial do fabricante"
                  value={provenance}
                  onChange={(e) => setProvenance(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="media-license" className="text-sm font-medium">
                  Licença de uso
                </label>
                <Input
                  id="media-license"
                  placeholder="Ex.: Autorização do fabricante"
                  value={license}
                  onChange={(e) => setLicense(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="media-order" className="text-sm font-medium">
                  Ordem de exibição
                </label>
                <Input
                  id="media-order"
                  type="number"
                  min={0}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                />
              </div>
              {isPlatformAdmin && (
                <div className="space-y-1.5">
                  <label htmlFor="media-scope" className="text-sm font-medium">
                    Escopo
                  </label>
                  <select
                    id="media-scope"
                    value={scope}
                    onChange={(e) =>
                      setScope(e.target.value as ProductMediaScope)
                    }
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                  >
                    <option value="GLOBAL">Global (catálogo)</option>
                    <option value="TENANT">Empresa (tenant)</option>
                  </select>
                </div>
              )}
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

            <Button type="submit" disabled={saving || !selectedProductId}>
              {saving ? "Enviando..." : "Salvar mídia"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3 lg:col-span-7">
        <h2 className="text-lg font-semibold">
          Mídia vinculada ao produto ({items.length})
        </h2>
        {loading ? (
          <p className="text-sm text-muted-foreground">Carregando mídia...</p>
        ) : items.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">
              Nenhuma mídia cadastrada para este produto ainda.
            </CardContent>
          </Card>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const canDelete =
                isPlatformAdmin ||
                (item.scope === "TENANT" &&
                  item.organizationId === organizationId);
              return (
                <li key={item.id}>
                  <Card>
                    <CardContent className="flex flex-wrap items-start justify-between gap-4 py-4">
                      <div className="flex items-start gap-3">
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                          {item.mediaKind === "IMAGE" ? (
                            <ImageIcon
                              className="size-5 text-muted-foreground"
                              aria-hidden
                            />
                          ) : (
                            <FileText
                              className="size-5 text-primary"
                              aria-hidden
                            />
                          )}
                        </div>
                        <div className="space-y-1 text-sm">
                          <p className="font-medium">{item.altText}</p>
                          <p className="text-xs text-muted-foreground">
                            Origem: {item.provenance} · Licença: {item.license}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Ordem: {item.sortOrder} · Tipo: {item.mime}
                          </p>
                          {item.reviewNote && (
                            <p className="text-xs text-amber-700 dark:text-amber-300">
                              Nota da moderação: {item.reviewNote}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">
                          {PRODUCT_MEDIA_SCOPE_LABELS[item.scope]}
                        </Badge>
                        <Badge
                          variant={
                            item.reviewStatus === "APPROVED"
                              ? "default"
                              : item.reviewStatus === "REJECTED"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {
                            PRODUCT_MEDIA_REVIEW_STATUS_LABELS[
                              item.reviewStatus
                            ]
                          }
                        </Badge>
                        {canDelete && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={`Remover mídia ${item.altText}`}
                            onClick={() => void handleDelete(item.id)}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                            Remover
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
