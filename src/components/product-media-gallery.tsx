"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, FileText, ImageOff, Lock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  PRODUCT_MEDIA_REVIEW_STATUS_LABELS,
  PRODUCT_MEDIA_SCOPE_LABELS,
  type ProductMediaReviewStatus,
  type ProductMediaScope,
} from "@/modules/catalog/media-schemas";

export type ProductMediaGalleryItem = {
  id: string;
  productId: string;
  scope: ProductMediaScope;
  mime: string;
  mediaKind: "IMAGE" | "DOCUMENT";
  sortOrder: number;
  altText: string;
  provenance: string;
  license: string;
  reviewStatus: ProductMediaReviewStatus;
  contentUrl: string | null;
};

export function ProductMediaGallery({
  productName,
  authenticated,
  loginHref,
  items,
}: {
  productName: string;
  authenticated: boolean;
  loginHref: string;
  items: ProductMediaGalleryItem[];
}) {
  const images = items.filter(
    (item) => item.mediaKind === "IMAGE" && item.contentUrl !== null,
  );
  const documents = items.filter(
    (item) => item.mediaKind === "DOCUMENT" && item.contentUrl !== null,
  );

  const [selectedId, setSelectedId] = useState<string>(images[0]?.id ?? "");
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});

  const activeImage =
    images.find((img) => img.id === selectedId) ?? images[0] ?? null;

  const markFailed = (id: string) => {
    setFailedIds((prev) => ({ ...prev, [id]: true }));
  };

  if (!authenticated) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Mídia e especificações técnicas</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock
              className="mt-0.5 size-5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div className="space-y-1 text-sm">
              <p className="font-medium">
                Imagens e fichas técnicas com acesso autorizado
              </p>
              <p className="text-muted-foreground">
                Os arquivos de mídia de {productName} são privados por padrão e
                servidos com autorização para empresas autenticadas.
              </p>
            </div>
          </div>
          <Link href={loginHref} className={buttonVariants({ size: "sm" })}>
            Entrar para visualizar mídia
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Mídia e especificações técnicas</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {images.length === 0 && documents.length === 0 ? (
          <div
            role="status"
            className="flex items-center gap-3 rounded-lg border border-dashed p-6 text-sm text-muted-foreground"
          >
            <ImageOff className="size-5 shrink-0" aria-hidden />
            <div>
              <p className="font-medium text-foreground">
                Nenhuma mídia aprovada disponível para este produto.
              </p>
              <p>
                Imagens e fichas técnicas aparecem aqui após envio autorizado e
                revisão.
              </p>
            </div>
          </div>
        ) : null}

        {activeImage && (
          <div className="space-y-4">
            <figure className="space-y-3">
              <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
                {failedIds[activeImage.id] || !activeImage.contentUrl ? (
                  <div
                    role="img"
                    aria-label={activeImage.altText}
                    className="flex flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground"
                  >
                    <ImageOff className="size-8" aria-hidden />
                    <p className="font-medium text-foreground">
                      Prévia indisponível
                    </p>
                    <p className="max-w-md">{activeImage.altText}</p>
                  </div>
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={activeImage.contentUrl}
                    alt={activeImage.altText}
                    onError={() => markFailed(activeImage.id)}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
              <figcaption className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                <div className="space-y-0.5">
                  <p className="font-medium text-foreground">
                    {activeImage.altText}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="size-3.5" aria-hidden />
                      Origem: {activeImage.provenance}
                    </span>
                    <span>Licença: {activeImage.license}</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline">
                    {PRODUCT_MEDIA_SCOPE_LABELS[activeImage.scope]}
                  </Badge>
                  {activeImage.reviewStatus !== "APPROVED" && (
                    <Badge variant="secondary">
                      {
                        PRODUCT_MEDIA_REVIEW_STATUS_LABELS[
                          activeImage.reviewStatus
                        ]
                      }
                    </Badge>
                  )}
                </div>
              </figcaption>
            </figure>

            {images.length > 1 && (
              <div
                role="list"
                aria-label="Miniaturas de imagens do produto"
                className="flex flex-wrap gap-2"
              >
                {images.map((img, index) => {
                  const selected = img.id === activeImage.id;
                  return (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => setSelectedId(img.id)}
                      aria-pressed={selected}
                      aria-label={`Ver imagem ${index + 1}: ${img.altText}`}
                      className={`relative h-16 w-20 overflow-hidden rounded-md border bg-muted/40 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        selected
                          ? "ring-2 ring-primary"
                          : "opacity-80 hover:opacity-100"
                      }`}
                    >
                      {failedIds[img.id] || !img.contentUrl ? (
                        <span className="flex h-full w-full items-center justify-center text-muted-foreground">
                          <ImageOff className="size-4" aria-hidden />
                        </span>
                      ) : (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={img.contentUrl}
                          alt={img.altText}
                          onError={() => markFailed(img.id)}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {documents.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">
              Fichas técnicas e anexos (PDF)
            </h3>
            <ul className="divide-y rounded-lg border">
              {documents.map((doc) => {
                const href = doc.contentUrl?.startsWith("/api/")
                  ? `${doc.contentUrl}?download=1`
                  : doc.contentUrl;
                return (
                  <li
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                  >
                    <div className="flex items-start gap-2.5">
                      <FileText
                        className="mt-0.5 size-4 shrink-0 text-primary"
                        aria-hidden
                      />
                      <div className="space-y-0.5">
                        <p className="font-medium">{doc.altText}</p>
                        <p className="text-xs text-muted-foreground">
                          Origem: {doc.provenance} · Licença: {doc.license}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">
                        {PRODUCT_MEDIA_SCOPE_LABELS[doc.scope]}
                      </Badge>
                      {href && (
                        <a
                          href={href}
                          target={
                            doc.contentUrl?.startsWith("/api/")
                              ? undefined
                              : "_blank"
                          }
                          rel={
                            doc.contentUrl?.startsWith("/api/")
                              ? undefined
                              : "noopener noreferrer"
                          }
                          className={buttonVariants({
                            variant: "outline",
                            size: "sm",
                          })}
                        >
                          <Download className="size-3.5" aria-hidden />
                          Baixar PDF
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
