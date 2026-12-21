"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Package,
  Pencil,
  Plus,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { CatalogXlsxImportPanel } from "@/components/catalog-xlsx-import-panel";
import { OfferAvailabilityBadge } from "@/components/offer-availability-badge";
import { ProductMediaManager } from "@/components/product-media-manager";
import { RestrictedBadge } from "@/components/restricted-badge";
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
import { formatCents } from "@/lib/format";
import type { OfferAvailabilityStatus } from "@/modules/catalog/availability";
import type { CategoryRecord } from "@/modules/catalog/categories";
import type { CsvImportReport } from "@/modules/catalog/csv-import";
import type { SupplierOfferRecord } from "@/modules/catalog/offers";
import type { CanonicalProductRecord } from "@/modules/catalog/products";
import { MAX_PG_INT32 } from "@/modules/catalog/schemas";
import {
  BASE_UNITS,
  formatPackLabel,
  normalizeUnitPriceCents,
  type BaseUnit,
} from "@/modules/catalog/units";
import {
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  type DocumentType,
} from "@/modules/compliance/restriction";

type SupplierOption = {
  id: string;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  state: string | null;
  city: string | null;
};

type TierDraft = {
  minQuantity: string;
  maxQuantity: string;
  unitPriceBrl: string;
};

type TabKey = "offers" | "products" | "media" | "csv";

function parseBrlInputToCents(raw: string): number | null {
  const trimmed = raw.trim().replace(/^R\$\s*/i, "");
  if (!trimmed) return null;
  const normalized =
    trimmed.includes(",") && trimmed.includes(".")
      ? trimmed.replace(/\./g, "").replace(",", ".")
      : trimmed.includes(",")
        ? trimmed.replace(",", ".")
        : trimmed;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

const preciseBrl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

function formatNormalized(cents: number, baseUnit: string): string {
  const formatted =
    cents < 10 ? preciseBrl.format(cents / 100) : formatCents(cents);
  return `${formatted}/${baseUnit.toLowerCase()}`;
}

export function SupplierCatalogClient({
  initialSuppliers,
  initialCategories,
  initialProducts,
  initialOffers,
}: {
  initialSuppliers: SupplierOption[];
  initialCategories: CategoryRecord[];
  initialProducts: CanonicalProductRecord[];
  initialOffers: SupplierOfferRecord[];
}) {
  const [activeTab, setActiveTab] = useState<TabKey>("offers");
  const [suppliers] = useState(initialSuppliers);
  const [categories] = useState(initialCategories);
  const [products, setProducts] = useState(initialProducts);
  const [offers, setOffers] = useState(initialOffers);
  const [supplierId, setSupplierId] = useState(initialSuppliers[0]?.id ?? "");

  // Offer form state
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerProductId, setOfferProductId] = useState(
    initialProducts[0]?.id ?? "",
  );
  const [sku, setSku] = useState("");
  const [priceMode, setPriceMode] = useState<"PUBLIC_PRICE" | "ON_QUOTE">(
    "PUBLIC_PRICE",
  );
  const [referencePriceBrl, setReferencePriceBrl] = useState("");
  const [packUnit, setPackUnit] = useState("CX");
  const [packQuantity, setPackQuantity] = useState("1");
  const [minOrderQuantity, setMinOrderQuantity] = useState("1");
  const [availabilityStatus, setAvailabilityStatus] =
    useState<OfferAvailabilityStatus>("UNKNOWN");
  const [availabilityQuantity, setAvailabilityQuantity] = useState("");
  const [initialAvailabilityStatus, setInitialAvailabilityStatus] =
    useState<OfferAvailabilityStatus>("UNKNOWN");
  const [initialAvailabilityQuantity, setInitialAvailabilityQuantity] =
    useState("");
  const [editingOfferAvailabilityStale, setEditingOfferAvailabilityStale] =
    useState(false);
  const [confirmAvailabilityRevalidation, setConfirmAvailabilityRevalidation] =
    useState(false);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [offerSaving, setOfferSaving] = useState(false);
  const [offerActionPending, setOfferActionPending] = useState(false);
  const [offerFeedback, setOfferFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Product form state
  const [prodCategoryId, setProdCategoryId] = useState(
    initialCategories[0]?.id ?? "",
  );
  const [prodName, setProdName] = useState("");
  const [prodBrand, setProdBrand] = useState("");
  const [prodEan, setProdEan] = useState("");
  const [prodNcm, setProdNcm] = useState("");
  const [prodBaseUnit, setProdBaseUnit] = useState<BaseUnit>("UN");
  const [prodAliases, setProdAliases] = useState("");
  const [prodRestricted, setProdRestricted] = useState(false);
  const [prodDocs, setProdDocs] = useState<DocumentType[]>([]);
  const [prodAttrs, setProdAttrs] = useState<Record<string, string>>({});
  const [prodSaving, setProdSaving] = useState(false);
  const [prodFeedback, setProdFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // CSV import state
  const [csvText, setCsvText] = useState("");
  const [csvRunning, setCsvRunning] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvReport, setCsvReport] = useState<CsvImportReport | null>(null);

  const selectedOfferProduct = useMemo(
    () => products.find((p) => p.id === offerProductId),
    [products, offerProductId],
  );

  const selectedProdCategory = useMemo(
    () => categories.find((c) => c.id === prodCategoryId),
    [categories, prodCategoryId],
  );

  const liveNormalizedPreview = useMemo(() => {
    if (priceMode !== "PUBLIC_PRICE" || !selectedOfferProduct) return null;
    const cents = parseBrlInputToCents(referencePriceBrl);
    const qty = Number(packQuantity.replace(",", "."));
    if (cents === null || !Number.isFinite(qty) || qty <= 0) return null;
    const norm = normalizeUnitPriceCents(cents, qty);
    return {
      packLabel: formatPackLabel(
        packUnit || "UN",
        qty,
        selectedOfferProduct.baseUnit,
      ),
      normalizedLabel: formatNormalized(norm, selectedOfferProduct.baseUnit),
    };
  }, [
    priceMode,
    referencePriceBrl,
    packQuantity,
    packUnit,
    selectedOfferProduct,
  ]);

  const loadSupplierOffers = async (nextSupplierId: string) => {
    if (nextSupplierId !== supplierId) {
      resetOfferForm();
      setOfferFeedback(null);
    }
    setSupplierId(nextSupplierId);
    if (!nextSupplierId) {
      setOffers([]);
      return;
    }
    const res = await fetch(
      `/api/offers?supplierOrganizationId=${encodeURIComponent(nextSupplierId)}`,
      { cache: "no-store" },
    );
    if (res.ok) {
      const data = await res.json();
      setOffers(data.offers);
    }
  };

  const refreshProducts = async () => {
    const res = await fetch("/api/products", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setProducts(data.products);
    }
  };

  const resetOfferForm = () => {
    setEditingOfferId(null);
    setSku("");
    setPriceMode("PUBLIC_PRICE");
    setReferencePriceBrl("");
    setPackUnit("CX");
    setPackQuantity("1");
    setMinOrderQuantity("1");
    setAvailabilityStatus("UNKNOWN");
    setAvailabilityQuantity("");
    setInitialAvailabilityStatus("UNKNOWN");
    setInitialAvailabilityQuantity("");
    setEditingOfferAvailabilityStale(false);
    setConfirmAvailabilityRevalidation(false);
    setTiers([]);
  };

  const startEditOffer = (offer: SupplierOfferRecord) => {
    setEditingOfferId(offer.id);
    setOfferProductId(offer.productId);
    setSku(offer.sku ?? "");
    setPriceMode(offer.priceMode);
    setReferencePriceBrl(
      offer.referencePriceCents !== null
        ? (offer.referencePriceCents / 100).toFixed(2)
        : "",
    );
    setPackUnit(offer.packUnit);
    setPackQuantity(String(offer.packQuantity));
    setMinOrderQuantity(String(offer.minOrderQuantity));
    const initQty =
      offer.availability.quantity !== null
        ? String(offer.availability.quantity)
        : "";
    setAvailabilityStatus(offer.availability.status);
    setAvailabilityQuantity(initQty);
    setInitialAvailabilityStatus(offer.availability.status);
    setInitialAvailabilityQuantity(initQty);
    setEditingOfferAvailabilityStale(offer.availability.isStale);
    setConfirmAvailabilityRevalidation(false);
    setTiers(
      offer.tiers.map((t) => ({
        minQuantity: String(t.minQuantity),
        maxQuantity: t.maxQuantity !== null ? String(t.maxQuantity) : "",
        unitPriceBrl: (t.unitPriceCents / 100).toFixed(2),
      })),
    );
    setOfferFeedback(null);
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId) return;
    setOfferSaving(true);
    setOfferFeedback(null);

    try {
      let parsedReferencePriceCents: number | null = null;
      if (priceMode === "PUBLIC_PRICE" && referencePriceBrl.trim()) {
        parsedReferencePriceCents = parseBrlInputToCents(referencePriceBrl);
        if (parsedReferencePriceCents === null) {
          setOfferFeedback({
            type: "error",
            message:
              "Preço de referência inválido. Informe um valor numérico em reais (ex.: 52,90).",
          });
          setOfferSaving(false);
          return;
        }
      }

      const parsedTiers: Array<{
        minQuantity: number;
        maxQuantity: number | null;
        unitPriceCents: number;
      }> = [];
      if (priceMode === "PUBLIC_PRICE") {
        for (const t of tiers) {
          if (!t.minQuantity.trim() && !t.unitPriceBrl.trim()) continue;
          const unitPriceCents = parseBrlInputToCents(t.unitPriceBrl);
          if (unitPriceCents === null) {
            setOfferFeedback({
              type: "error",
              message: `Preço de faixa inválido ("${t.unitPriceBrl}"). Informe um valor numérico em reais.`,
            });
            setOfferSaving(false);
            return;
          }
          parsedTiers.push({
            minQuantity: Number(t.minQuantity),
            maxQuantity: t.maxQuantity.trim() ? Number(t.maxQuantity) : null,
            unitPriceCents,
          });
        }
      }

      const trimmedMinOrderQuantity = minOrderQuantity.trim();
      const parsedMinOrderQuantity = trimmedMinOrderQuantity
        ? Number(trimmedMinOrderQuantity)
        : 1;
      if (
        !Number.isInteger(parsedMinOrderQuantity) ||
        parsedMinOrderQuantity < 1 ||
        parsedMinOrderQuantity > MAX_PG_INT32
      ) {
        setOfferFeedback({
          type: "error",
          message: `Pedido mínimo deve ser um inteiro entre 1 e ${MAX_PG_INT32}.`,
        });
        setOfferSaving(false);
        return;
      }

      const trimmedAvailabilityQuantity = availabilityQuantity.trim();
      const parsedAvailabilityQuantity = trimmedAvailabilityQuantity
        ? Number(trimmedAvailabilityQuantity)
        : null;
      if (
        parsedAvailabilityQuantity !== null &&
        (!Number.isInteger(parsedAvailabilityQuantity) ||
          parsedAvailabilityQuantity < 0 ||
          parsedAvailabilityQuantity > MAX_PG_INT32)
      ) {
        setOfferFeedback({
          type: "error",
          message: `Quantidade disponível deve ser um inteiro entre 0 e ${MAX_PG_INT32}.`,
        });
        setOfferSaving(false);
        return;
      }

      const availabilityModified =
        !editingOfferId ||
        confirmAvailabilityRevalidation ||
        availabilityStatus !== initialAvailabilityStatus ||
        trimmedAvailabilityQuantity !== initialAvailabilityQuantity;

      const payload = {
        supplierOrganizationId: supplierId,
        productId: offerProductId,
        sku: sku.trim() || null,
        priceMode,
        referencePriceCents: parsedReferencePriceCents,
        packUnit: packUnit.trim().toUpperCase() || "UN",
        packQuantity: Number(packQuantity.replace(",", ".")),
        minOrderQuantity: parsedMinOrderQuantity,
        ...(availabilityModified
          ? {
              availabilityStatus,
              availabilityQuantity:
                availabilityStatus === "AVAILABLE" ||
                availabilityStatus === "LIMITED"
                  ? parsedAvailabilityQuantity
                  : null,
            }
          : {}),
        tiers: parsedTiers,
      };

      const url = editingOfferId
        ? `/api/offers/${editingOfferId}`
        : "/api/offers";
      const method = editingOfferId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setOfferFeedback({
          type: "error",
          message:
            data?.error?.details?.[0]?.message ??
            data?.error?.message ??
            "Erro ao salvar oferta.",
        });
        return;
      }

      await loadSupplierOffers(supplierId);
      setOfferFeedback({
        type: "success",
        message: editingOfferId ? "Oferta atualizada." : "Oferta cadastrada.",
      });
      resetOfferForm();
    } catch {
      setOfferFeedback({
        type: "error",
        message: "Falha de rede ao salvar oferta.",
      });
    } finally {
      setOfferSaving(false);
    }
  };

  const handleOfferAction = async (
    offer: SupplierOfferRecord,
    action: "toggle" | "remove",
  ) => {
    const remove = action === "remove";
    if (
      remove &&
      !window.confirm(`Remover a oferta de "${offer.productName}"?`)
    )
      return;

    setOfferActionPending(true);
    setOfferFeedback(null);
    try {
      const res = await fetch(
        `/api/offers/${offer.id}`,
        remove
          ? { method: "DELETE" }
          : {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ isActive: !offer.isActive }),
            },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          data?.error?.message ?? "Não foi possível alterar a oferta.",
        );
      }
      if (remove && editingOfferId === offer.id) resetOfferForm();
      await loadSupplierOffers(supplierId);
      setOfferFeedback({
        type: "success",
        message: remove
          ? `Oferta de "${offer.productName}" removida.`
          : offer.isActive
            ? "Oferta desativada."
            : "Oferta reativada.",
      });
    } catch (error) {
      setOfferFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Não foi possível alterar a oferta.",
      });
    } finally {
      setOfferActionPending(false);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdSaving(true);
    setProdFeedback(null);

    try {
      const schema = selectedProdCategory?.attributeSchema ?? {};
      const typedAttrs: Record<string, string | number | boolean> = {};
      for (const [key, rawVal] of Object.entries(prodAttrs)) {
        const trimmed = rawVal.trim();
        if (!trimmed) continue;
        const def = schema[key];
        if (def?.type === "number") {
          const n = Number(trimmed.replace(",", "."));
          if (Number.isFinite(n)) typedAttrs[key] = n;
        } else if (def?.type === "boolean") {
          typedAttrs[key] = trimmed === "true";
        } else {
          typedAttrs[key] = trimmed;
        }
      }

      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId: prodCategoryId,
          name: prodName.trim(),
          brand: prodBrand.trim() || null,
          gtinEan: prodEan.trim() || null,
          ncm: prodNcm.trim() || null,
          baseUnit: prodBaseUnit,
          aliases: prodAliases
            .split(",")
            .map((a) => a.trim())
            .filter(Boolean),
          attributes: typedAttrs,
          restricted: prodRestricted,
          requiredBuyerDocTypes: prodRestricted ? prodDocs : [],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProdFeedback({
          type: "error",
          message: data?.error?.message ?? "Erro ao criar produto.",
        });
        return;
      }

      await refreshProducts();
      setOfferProductId(data.product.id);
      setProdName("");
      setProdBrand("");
      setProdEan("");
      setProdNcm("");
      setProdAliases("");
      setProdAttrs({});
      setProdRestricted(false);
      setProdDocs([]);
      setProdFeedback({
        type: "success",
        message: `Produto "${data.product.name}" criado e pronto para receber ofertas.`,
      });
    } catch {
      setProdFeedback({
        type: "error",
        message: "Falha de rede ao criar produto.",
      });
    } finally {
      setProdSaving(false);
    }
  };

  const runCsvImport = async (dryRun: boolean) => {
    if (!supplierId || !csvText.trim()) return;
    setCsvRunning(true);
    setCsvError(null);
    try {
      const res = await fetch("/api/offers/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierOrganizationId: supplierId,
          csv: csvText,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCsvError(data?.error?.message ?? "Erro ao processar CSV.");
        return;
      }
      setCsvReport(data.report);
      if (!dryRun) {
        await Promise.all([loadSupplierOffers(supplierId), refreshProducts()]);
      }
    } catch {
      setCsvError("Falha de rede ao enviar CSV.");
    } finally {
      setCsvRunning(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setCsvReport(null);
    setCsvError(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4">
        <div className="min-w-[260px] flex-1">
          <label
            htmlFor="supplier-select"
            className="mb-1 block text-xs font-medium text-muted-foreground"
          >
            Fornecedor ativo
          </label>
          <select
            id="supplier-select"
            value={supplierId}
            onChange={(e) => loadSupplierOffers(e.target.value)}
            className="h-9 w-full max-w-md rounded-lg border border-input bg-background px-2.5 text-sm outline-none"
          >
            {suppliers.map((sup) => (
              <option key={sup.id} value={sup.id}>
                {sup.tradeName || sup.legalName} ({sup.state || "BR"})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={activeTab === "offers" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("offers")}
          >
            <Package className="size-3.5" />
            Minhas ofertas ({offers.length})
          </Button>
          <Button
            type="button"
            variant={activeTab === "products" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("products")}
          >
            <Plus className="size-3.5" />
            Produtos canônicos ({products.length})
          </Button>
          <Button
            type="button"
            variant={activeTab === "media" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("media")}
          >
            <ImageIcon className="size-3.5" />
            Mídia dos produtos
          </Button>
          <Button
            type="button"
            variant={activeTab === "csv" ? "default" : "outline"}
            size="sm"
            onClick={() => setActiveTab("csv")}
          >
            <FileSpreadsheet className="size-3.5" />
            Importar CSV
          </Button>
          <a
            href={`/api/offers/export?supplierOrganizationId=${encodeURIComponent(supplierId)}`}
            download="catalogo-fornecedor-supplyhub.csv"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download className="size-3.5" />
            Exportar CSV
          </a>
        </div>
      </div>

      {activeTab === "offers" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <h2 className="text-lg font-semibold">Ofertas cadastradas</h2>
            {offers.length === 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    Nenhuma oferta ainda
                  </CardTitle>
                  <CardDescription>
                    Cadastre manualmente ao lado ou importe um CSV.
                  </CardDescription>
                </CardHeader>
              </Card>
            ) : (
              <div className="space-y-3">
                {offers.map((offer) => (
                  <Card key={offer.id} size="sm">
                    <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">
                            {offer.productName}
                          </span>
                          {offer.sku && (
                            <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                              {offer.sku}
                            </code>
                          )}
                          <Badge
                            variant={
                              offer.priceMode === "PUBLIC_PRICE"
                                ? "secondary"
                                : "outline"
                            }
                          >
                            {offer.priceMode === "PUBLIC_PRICE"
                              ? "Preço de referência"
                              : "Sob cotação"}
                          </Badge>
                          {!offer.isActive && (
                            <Badge variant="outline">Inativa</Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {offer.categoryName} · {offer.packLabel} · Pedido
                          mín.: {offer.minOrderQuantity}
                        </p>
                        <OfferAvailabilityBadge
                          availability={offer.availability}
                        />
                        {offer.priceMode === "PUBLIC_PRICE" &&
                          offer.referencePriceCents !== null && (
                            <p className="text-sm font-medium text-primary">
                              {formatCents(offer.referencePriceCents)}{" "}
                              {offer.normalizedUnitPriceCents !== null && (
                                <span className="text-xs font-normal text-muted-foreground">
                                  (
                                  {formatNormalized(
                                    offer.normalizedUnitPriceCents,
                                    offer.productBaseUnit,
                                  )}
                                  )
                                </span>
                              )}
                            </p>
                          )}
                        {offer.tiers.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1 text-[11px] text-muted-foreground">
                            {offer.tiers.map((t) => (
                              <span
                                key={t.minQuantity}
                                className="rounded bg-secondary px-1.5 py-0.5"
                              >
                                {t.minQuantity}
                                {t.maxQuantity
                                  ? `–${t.maxQuantity}`
                                  : "+"}: {formatCents(t.unitPriceCents)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={offerSaving || offerActionPending}
                          onClick={() => handleOfferAction(offer, "toggle")}
                        >
                          {offer.isActive ? "Desativar" : "Reativar"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => startEditOffer(offer)}
                          title="Editar oferta"
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={offerSaving || offerActionPending}
                          onClick={() => handleOfferAction(offer, "remove")}
                          title="Remover oferta"
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5">
            <Card className="sticky top-6">
              <CardHeader>
                <CardTitle className="text-base">
                  {editingOfferId ? "Editar oferta" : "Nova oferta"}
                </CardTitle>
                <CardDescription>
                  Configure embalagem, conversão para unidade base e modo de
                  preço.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveOffer} className="space-y-3">
                  {offerFeedback && (
                    <div
                      className={
                        offerFeedback.type === "error"
                          ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                          : "rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary"
                      }
                    >
                      {offerFeedback.message}
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Produto canônico
                    </label>
                    <select
                      value={offerProductId}
                      disabled={Boolean(editingOfferId)}
                      onChange={(e) => setOfferProductId(e.target.value)}
                      className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none disabled:opacity-60"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.baseUnit})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        SKU interno
                      </label>
                      <Input
                        value={sku}
                        onChange={(e) => setSku(e.target.value)}
                        placeholder="Ex.: VS-LUVA-M"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Pedido mínimo (embalagens)
                      </label>
                      <Input
                        type="number"
                        min={1}
                        max={MAX_PG_INT32}
                        step={1}
                        value={minOrderQuantity}
                        onChange={(e) => setMinOrderQuantity(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Unidade da embalagem
                      </label>
                      <Input
                        required
                        value={packUnit}
                        onChange={(e) => setPackUnit(e.target.value)}
                        placeholder="CX, PCT, FR, UN"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Fator ({selectedOfferProduct?.baseUnit ?? "UN"}/emb.)
                      </label>
                      <Input
                        required
                        value={packQuantity}
                        onChange={(e) => setPackQuantity(e.target.value)}
                        placeholder="100"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border p-3">
                    <span className="block text-xs font-medium text-muted-foreground">
                      Modo de preço
                    </span>
                    <div className="flex gap-4 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name="priceMode"
                          checked={priceMode === "PUBLIC_PRICE"}
                          onChange={() => setPriceMode("PUBLIC_PRICE")}
                        />
                        Preço de referência
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name="priceMode"
                          checked={priceMode === "ON_QUOTE"}
                          onChange={() => setPriceMode("ON_QUOTE")}
                        />
                        Sob cotação
                      </label>
                    </div>

                    {priceMode === "PUBLIC_PRICE" && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-xs font-medium text-muted-foreground">
                          Preço da embalagem (R$)
                        </label>
                        <Input
                          value={referencePriceBrl}
                          onChange={(e) => setReferencePriceBrl(e.target.value)}
                          placeholder="49,90"
                        />
                        {liveNormalizedPreview && (
                          <p className="text-xs text-primary">
                            {liveNormalizedPreview.packLabel} →{" "}
                            <strong>
                              {liveNormalizedPreview.normalizedLabel}
                            </strong>
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {priceMode === "PUBLIC_PRICE" && (
                    <div className="space-y-2 rounded-lg border p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">
                          Faixas de desconto por volume (opcional)
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() =>
                            setTiers((prev) => [
                              ...prev,
                              {
                                minQuantity: "",
                                maxQuantity: "",
                                unitPriceBrl: "",
                              },
                            ])
                          }
                        >
                          <Plus className="size-3" />
                          Faixa
                        </Button>
                      </div>
                      {tiers.map((tier, idx) => (
                        <div key={idx} className="grid grid-cols-10 gap-1.5">
                          <Input
                            className="col-span-3 h-7 text-xs"
                            placeholder="Min"
                            value={tier.minQuantity}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, minQuantity: e.target.value }
                                    : t,
                                ),
                              )
                            }
                          />
                          <Input
                            className="col-span-3 h-7 text-xs"
                            placeholder="Max (vazio=+)"
                            value={tier.maxQuantity}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, maxQuantity: e.target.value }
                                    : t,
                                ),
                              )
                            }
                          />
                          <Input
                            className="col-span-3 h-7 text-xs"
                            placeholder="R$"
                            value={tier.unitPriceBrl}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, unitPriceBrl: e.target.value }
                                    : t,
                                ),
                              )
                            }
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="col-span-1"
                            onClick={() =>
                              setTiers((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                          >
                            <Trash2 className="size-3 text-destructive" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 rounded-lg border p-2.5">
                    {editingOfferId && editingOfferAvailabilityStale && (
                      <div
                        role="status"
                        className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200"
                      >
                        <p className="font-medium">
                          Disponibilidade desatualizada (expirada há mais de 7
                          dias)
                        </p>
                        <p className="mt-0.5 text-[11px] opacity-90">
                          O último status registrado expirou para compradores.
                          Alterar o status/quantidade ou marcar a opção abaixo
                          revalida o estado escolhido ao salvar.
                        </p>
                        <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[11px] font-medium">
                          <input
                            type="checkbox"
                            checked={confirmAvailabilityRevalidation}
                            onChange={(e) =>
                              setConfirmAvailabilityRevalidation(
                                e.target.checked,
                              )
                            }
                            className="size-3.5 rounded border-amber-600"
                          />
                          Revalidar disponibilidade selecionada ao salvar
                        </label>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-muted-foreground">
                          Disponibilidade (indicativa)
                        </label>
                        <select
                          value={availabilityStatus}
                          onChange={(e) =>
                            setAvailabilityStatus(
                              e.target.value as OfferAvailabilityStatus,
                            )
                          }
                          className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs"
                        >
                          <option value="UNKNOWN">Desconhecida</option>
                          <option value="AVAILABLE">Disponível</option>
                          <option value="LIMITED">Estoque limitado</option>
                          <option value="UNAVAILABLE">Indisponível</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-muted-foreground">
                          Qtd. estimada (opcional)
                        </label>
                        <Input
                          type="text"
                          inputMode="numeric"
                          disabled={
                            availabilityStatus !== "AVAILABLE" &&
                            availabilityStatus !== "LIMITED"
                          }
                          value={availabilityQuantity}
                          onChange={(e) =>
                            setAvailabilityQuantity(e.target.value)
                          }
                          placeholder="Sem reserva"
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      type="submit"
                      disabled={
                        offerSaving || offerActionPending || !supplierId
                      }
                      className="flex-1"
                    >
                      {offerSaving
                        ? "Salvando..."
                        : editingOfferId
                          ? "Salvar oferta"
                          : "Cadastrar oferta"}
                    </Button>
                    {editingOfferId && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={resetOfferForm}
                      >
                        Cancelar
                      </Button>
                    )}
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === "products" && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <h2 className="text-lg font-semibold">
              Catálogo canônico ({products.length})
            </h2>
            <div className="space-y-2">
              {products.map((prod) => (
                <Card key={prod.id} size="sm">
                  <CardContent className="space-y-1 pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{prod.name}</span>
                      <Badge variant="secondary">{prod.segmentName}</Badge>
                      <Badge variant="outline">{prod.baseUnit}</Badge>
                      {prod.hasIncompatibleAttributes && (
                        <Badge
                          variant="outline"
                          className="border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                        >
                          Atributos pendentes
                        </Badge>
                      )}
                      {prod.restriction.restricted && (
                        <RestrictedBadge
                          requiredDocs={prod.restriction.requiredDocs}
                        />
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {prod.brand ? `${prod.brand} · ` : ""}
                      {prod.categoryName}
                      {prod.gtinEan ? ` · EAN ${prod.gtinEan}` : ""}
                      {prod.ncm ? ` · NCM ${prod.ncm}` : ""}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5">
            <Card className="sticky top-6">
              <CardHeader>
                <CardTitle className="text-base">
                  Novo produto canônico
                </CardTitle>
                <CardDescription>
                  Cadastre um produto padronizado compartilhado entre
                  fornecedores.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateProduct} className="space-y-3">
                  {prodFeedback && (
                    <div
                      className={
                        prodFeedback.type === "error"
                          ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                          : "rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary"
                      }
                    >
                      {prodFeedback.message}
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Categoria
                    </label>
                    <select
                      value={prodCategoryId}
                      onChange={(e) => {
                        setProdCategoryId(e.target.value);
                        setProdAttrs({});
                      }}
                      className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.segmentName} · {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Nome do produto
                    </label>
                    <Input
                      required
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      placeholder="Ex.: Luva nitrílica sem pó G"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Marca
                      </label>
                      <Input
                        value={prodBrand}
                        onChange={(e) => setProdBrand(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        Unidade base
                      </label>
                      <select
                        value={prodBaseUnit}
                        onChange={(e) =>
                          setProdBaseUnit(e.target.value as BaseUnit)
                        }
                        className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                      >
                        {BASE_UNITS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        GTIN / EAN (8–14 dígitos)
                      </label>
                      <Input
                        value={prodEan}
                        onChange={(e) => setProdEan(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-muted-foreground">
                        NCM (8 dígitos)
                      </label>
                      <Input
                        value={prodNcm}
                        onChange={(e) => setProdNcm(e.target.value)}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Apelidos de busca (separados por vírgula)
                    </label>
                    <Input
                      value={prodAliases}
                      onChange={(e) => setProdAliases(e.target.value)}
                      placeholder="Ex.: luva nitrilica, luva procedimento"
                    />
                  </div>

                  {selectedProdCategory &&
                    Object.keys(selectedProdCategory.attributeSchema).length >
                      0 && (
                      <div className="space-y-2 rounded-lg border p-3">
                        <span className="block text-xs font-medium text-muted-foreground">
                          Atributos da categoria
                        </span>
                        {Object.entries(
                          selectedProdCategory.attributeSchema,
                        ).map(([key, def]) => (
                          <div key={key}>
                            <label className="mb-1 block text-xs text-muted-foreground">
                              {def.label}
                              {def.unit ? ` (${def.unit})` : ""}
                              {def.required ? " *" : ""}
                            </label>
                            {def.type === "select" && def.options ? (
                              <select
                                value={prodAttrs[key] ?? ""}
                                onChange={(e) =>
                                  setProdAttrs((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                                className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                              >
                                <option value="">Selecione...</option>
                                {def.options.map((o) => (
                                  <option key={o} value={o}>
                                    {o}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <Input
                                type={def.type === "number" ? "number" : "text"}
                                step={def.type === "number" ? "any" : undefined}
                                value={prodAttrs[key] ?? ""}
                                onChange={(e) =>
                                  setProdAttrs((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                  <div className="space-y-2 rounded-lg border p-3">
                    <label className="flex items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={prodRestricted}
                        onChange={(e) => setProdRestricted(e.target.checked)}
                      />
                      Produto de venda restrita (exige documentos do comprador)
                    </label>
                    {prodRestricted && (
                      <div className="grid grid-cols-2 gap-1 text-xs">
                        {DOCUMENT_TYPES.map((doc) => (
                          <label key={doc} className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={prodDocs.includes(doc)}
                              onChange={() =>
                                setProdDocs((prev) =>
                                  prev.includes(doc)
                                    ? prev.filter((d) => d !== doc)
                                    : [...prev, doc],
                                )
                              }
                            />
                            {DOCUMENT_TYPE_LABELS[doc]}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  <Button
                    type="submit"
                    disabled={prodSaving}
                    className="w-full"
                  >
                    {prodSaving ? "Criando..." : "Criar produto canônico"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === "csv" && (
        <div className="space-y-4">
          <CatalogXlsxImportPanel supplierId={supplierId} />
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    Importação de catálogo via CSV
                  </CardTitle>
                  <CardDescription>
                    Aceita vírgula (,) ou ponto e vírgula (;), preços em R$,
                    conversão de embalagem e faixas de volume (ex.:
                    1-9:52.90|10-49:48.90|50+:45.00).
                  </CardDescription>
                </div>
                <a
                  href="/api/offers/import"
                  download="catalogo-supplyhub-modelo.csv"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  <Download className="size-3.5" />
                  Baixar modelo CSV
                </a>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs font-medium hover:bg-muted/50">
                  <Upload className="size-3.5" />
                  Selecionar arquivo .csv
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                </label>
                <span className="text-xs text-muted-foreground">
                  ou cole o conteúdo CSV abaixo:
                </span>
              </div>

              <textarea
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="sku,product_name,brand,category_slug,gtin_ean,ncm,base_unit,pack_unit,pack_quantity,price_mode,reference_price,min_order_quantity,tiers,restricted"
                className="w-full rounded-lg border border-input bg-background p-3 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />

              {csvError && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {csvError}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={csvRunning || !csvText.trim() || !supplierId}
                  onClick={() => runCsvImport(true)}
                >
                  Validar CSV (simulação)
                </Button>
                <Button
                  type="button"
                  disabled={csvRunning || !csvText.trim() || !supplierId}
                  onClick={() => runCsvImport(false)}
                >
                  {csvRunning ? "Processando..." : "Importar ofertas"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {csvReport && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">
                  Relatório de{" "}
                  {csvReport.dryRun ? "validação (simulação)" : "importação"}
                </CardTitle>
                <CardDescription>
                  Total: {csvReport.totalRows} linha(s) · Válidas:{" "}
                  {csvReport.validRows} · Importadas: {csvReport.importedRows} ·
                  Erros: {csvReport.errorRows} · Novos produtos:{" "}
                  {csvReport.createdProducts} · Ofertas atualizadas:{" "}
                  {csvReport.upsertedOffers}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b text-muted-foreground">
                        <th className="py-2 pr-3">Linha</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">SKU</th>
                        <th className="py-2 pr-3">Produto</th>
                        <th className="py-2 pr-3">Embalagem</th>
                        <th className="py-2 pr-3">Preço normalizado</th>
                        <th className="py-2">Detalhes / Erros</th>
                      </tr>
                    </thead>
                    <tbody>
                      {csvReport.rows.map((row) => (
                        <tr
                          key={row.rowNumber}
                          className="border-b last:border-0"
                        >
                          <td className="py-2 pr-3 font-mono">
                            {row.rowNumber}
                          </td>
                          <td className="py-2 pr-3">
                            {row.status === "error" ? (
                              <Badge variant="destructive">
                                <XCircle className="mr-1 size-3" />
                                Erro
                              </Badge>
                            ) : (
                              <Badge variant="secondary">
                                <CheckCircle2 className="mr-1 size-3" />
                                {row.status === "imported"
                                  ? "Importado"
                                  : "Válido"}
                              </Badge>
                            )}
                          </td>
                          <td className="py-2 pr-3 font-mono">
                            {row.sku ?? "—"}
                          </td>
                          <td className="py-2 pr-3 font-medium">
                            {row.productName}
                          </td>
                          <td className="py-2 pr-3">{row.packLabel ?? "—"}</td>
                          <td className="py-2 pr-3">
                            {row.normalizedUnitPriceCents !== null
                              ? row.normalizedUnitPriceCents < 1
                                ? preciseBrl.format(
                                    row.normalizedUnitPriceCents / 100,
                                  )
                                : formatCents(row.normalizedUnitPriceCents)
                              : row.priceMode === "ON_QUOTE"
                                ? "Sob cotação"
                                : "—"}
                          </td>
                          <td className="py-2 text-muted-foreground">
                            {row.errors.length > 0 ? (
                              <span className="text-destructive">
                                {row.errors.join(" ")}
                              </span>
                            ) : row.action === "create_product_and_offer" ? (
                              "Cria produto canônico + oferta"
                            ) : (
                              "Atualiza/cria oferta no produto existente"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {activeTab === "media" && (
        <ProductMediaManager
          products={products.map((p) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
          }))}
          organizationId={supplierId}
        />
      )}
    </div>
  );
}
