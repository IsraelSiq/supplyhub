"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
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
import { formatCents } from "@/lib/format";
import { CATALOG_IMPORT_TARGET_FIELDS } from "@/modules/catalog/import-fields";

type SavedMapping = {
  id: string;
  name: string;
  sourceType: "CSV" | "XLSX";
  sheetName: string | null;
  columnMap: Record<string, string>;
  isDefault: boolean;
};

type PreviewRow = {
  rowNumber: number;
  status: "valid" | "imported" | "error";
  dedupeStatus: "VALID" | "DUPLICATE" | "ERROR";
  action: "create_product_and_offer" | "upsert_offer" | "none";
  sku: string | null;
  productName: string;
  packLabel: string | null;
  normalizedUnitPriceCents: number | null;
  priceMode: "PUBLIC_PRICE" | "ON_QUOTE" | null;
  errors: string[];
};

type PreviewPayload = {
  sheetNames: string[];
  selectedSheet: string | null;
  headers: string[];
  suggestedColumnMap: Record<string, string>;
  appliedColumnMap: Record<string, string>;
  mappingErrors: string[];
  summary: {
    totalRows: number;
    validRows: number;
    duplicateRows: number;
    errorRows: number;
    wouldCreateProducts: number;
    wouldUpsertOffers: number;
  };
  rows: PreviewRow[];
};

type IngestionJobSummary = {
  id: string;
  sourceType: "CSV" | "XLSX";
  sourceFilename: string;
  sheetName: string | null;
  status:
    | "QUEUED"
    | "RUNNING"
    | "COMPLETED"
    | "PARTIAL_FAILURE"
    | "FAILED"
    | "CANCELLED";
  stage: string;
  totalRows: number;
  processedRows: number;
  publishedRows: number;
  duplicateRows: number;
  errorRows: number;
  errorSummary: string | null;
  parentJobId: string | null;
  reprocessCount: number;
  createdAt: string;
};

const TARGET_FIELD_LABELS: Record<string, string> = {
  sku: "SKU",
  product_id: "ID do Produto Canônico",
  product_name: "Nome do Produto",
  brand: "Marca",
  segment_slug: "Slug do Segmento",
  category_slug: "Slug da Categoria",
  gtin_ean: "GTIN / EAN",
  ncm: "NCM",
  base_unit: "Unidade Base",
  pack_unit: "Embalagem",
  pack_quantity: "Qtd. Embalagem",
  price_mode: "Modo de Preço",
  reference_price: "Preço de Referência (R$)",
  reference_price_cents: "Preço de Referência (centavos)",
  min_order_quantity: "Pedido Mínimo",
  tiers: "Faixas de Preço",
  restricted: "Venda Restrita",
  is_active: "Ativo",
  attributes: "Atributos (JSON)",
  availability_status: "Disponibilidade",
  availability_quantity: "Qtd. Disponível",
};

const JOB_STATUS_LABELS: Record<IngestionJobSummary["status"], string> = {
  QUEUED: "Na fila",
  RUNNING: "Processando",
  COMPLETED: "Concluído",
  PARTIAL_FAILURE: "Parcial com erros",
  FAILED: "Falhou",
  CANCELLED: "Cancelado",
};

export function CatalogXlsxImportPanel({ supplierId }: { supplierId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [mappings, setMappings] = useState<SavedMapping[]>([]);
  const [selectedMappingId, setSelectedMappingId] = useState("");
  const [mappingName, setMappingName] = useState("");
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [jobs, setJobs] = useState<IngestionJobSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewDirty, setPreviewDirty] = useState(false);

  const loadMappingsAndJobs = useCallback(async () => {
    if (!supplierId) return;
    try {
      const [mapRes, jobRes] = await Promise.all([
        fetch(
          `/api/offers/import/mappings?supplierOrganizationId=${encodeURIComponent(supplierId)}`,
        ),
        fetch(
          `/api/offers/import/jobs?supplierOrganizationId=${encodeURIComponent(supplierId)}&limit=10`,
        ),
      ]);
      if (mapRes.ok) {
        const data = (await mapRes.json()) as { mappings: SavedMapping[] };
        setMappings(data.mappings ?? []);
      }
      if (jobRes.ok) {
        const data = (await jobRes.json()) as { jobs: IngestionJobSummary[] };
        setJobs(data.jobs ?? []);
      }
    } catch {
      // Non-blocking initial load failure
    }
  }, [supplierId]);

  useEffect(() => {
    void loadMappingsAndJobs();
  }, [loadMappingsAndJobs]);

  async function runPreview(options?: {
    nextFile?: File | null;
    nextSheet?: string;
    nextColumnMap?: Record<string, string>;
    nextMappingId?: string;
  }) {
    const activeFile = options?.nextFile ?? file;
    if (!activeFile || !supplierId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", activeFile);
      formData.append("supplierOrganizationId", supplierId);
      const activeSheet = options?.nextSheet ?? sheetName;
      if (activeSheet) formData.append("sheetName", activeSheet);
      const activeMappingId = options?.nextMappingId ?? selectedMappingId;
      if (activeMappingId) formData.append("mappingId", activeMappingId);
      const activeMap = options?.nextColumnMap ?? columnMap;
      if (Object.keys(activeMap).length > 0) {
        formData.append("columnMap", JSON.stringify(activeMap));
      }

      const res = await fetch("/api/offers/import/xlsx/preview", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        preview?: PreviewPayload;
        error?: string;
        sheetNames?: string[];
        selectedSheet?: string;
      };
      if (!res.ok || !data.preview) {
        setError(data.error ?? "Falha ao gerar prévia da planilha XLSX.");
        setPreview(null);
        if (data.sheetNames) {
          setSheetNames(data.sheetNames);
          setSheetName(data.selectedSheet ?? "");
        }
        return;
      }
      setPreview(data.preview);
      setSheetNames(data.preview.sheetNames);
      setSheetName(data.preview.selectedSheet ?? "");
      setColumnMap(data.preview.appliedColumnMap);
      setPreviewDirty(false);
    } catch {
      setError("Erro de rede ao validar a planilha XLSX.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveMapping() {
    if (!supplierId || !mappingName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/offers/import/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierOrganizationId: supplierId,
          name: mappingName.trim(),
          sourceType: "XLSX",
          sheetName: sheetName || null,
          columnMap,
        }),
      });
      const data = (await res.json()) as {
        mapping?: SavedMapping;
        error?: string;
      };
      if (!res.ok || !data.mapping) {
        setError(data.error ?? "Não foi possível salvar o mapeamento.");
        return;
      }
      setNotice(`Mapeamento "${data.mapping.name}" salvo com sucesso.`);
      setMappingName("");
      setSelectedMappingId(data.mapping.id);
      await loadMappingsAndJobs();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMapping(id: string) {
    if (!supplierId) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/offers/import/mappings/${encodeURIComponent(id)}?supplierOrganizationId=${encodeURIComponent(supplierId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        if (selectedMappingId === id) setSelectedMappingId("");
        await loadMappingsAndJobs();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleEnqueueJob(allowDuplicate = false) {
    if (!file || !supplierId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("supplierOrganizationId", supplierId);
      if (sheetName) formData.append("sheetName", sheetName);
      if (selectedMappingId) formData.append("mappingId", selectedMappingId);
      if (Object.keys(columnMap).length > 0) {
        formData.append("columnMap", JSON.stringify(columnMap));
      }
      if (allowDuplicate) formData.append("allowDuplicate", "true");

      const res = await fetch("/api/offers/import/jobs", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        job?: IngestionJobSummary;
        deduplicated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.job) {
        setError(data.error ?? "Não foi possível enfileirar a importação.");
        return;
      }
      setNotice(
        data.deduplicated
          ? `Job idêntico já registrado (${data.job.id.slice(0, 8)} · ${JOB_STATUS_LABELS[data.job.status]}).`
          : `Importação assíncrona enfileirada (job ${data.job.id.slice(0, 8)}).`,
      );
      await loadMappingsAndJobs();
    } catch {
      setError("Erro de rede ao enviar a importação.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReprocessJob(jobId: string) {
    if (!supplierId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/offers/import/jobs/${encodeURIComponent(jobId)}/reprocess`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ supplierOrganizationId: supplierId }),
        },
      );
      const data = (await res.json()) as {
        job?: IngestionJobSummary;
        error?: string;
      };
      if (!res.ok || !data.job) {
        setError(data.error ?? "Não foi possível reprocessar o job.");
        return;
      }
      setNotice(
        `Reprocessamento enfileirado (novo job ${data.job.id.slice(0, 8)}).`,
      );
      await loadMappingsAndJobs();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileSpreadsheet className="size-4" />
                Importação XLSX assíncrona com mapeamento e prévia
              </CardTitle>
              <CardDescription>
                Envie planilhas .xlsx (até 5 MB e 5.000 linhas), selecione a
                aba, configure ou salve o mapeamento de colunas, valide na
                prévia sem gravar e confirme o enfileiramento assíncrono.
              </CardDescription>
            </div>
            <a
              href="/api/offers/import/xlsx"
              download="catalogo-supplyhub-modelo.xlsx"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Download className="size-3.5" />
              Baixar modelo XLSX
            </a>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs font-medium hover:bg-muted/50">
              <Upload className="size-3.5" />
              {file ? file.name : "Selecionar arquivo .xlsx"}
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  setFile(chosen);
                  setPreview(null);
                  setSheetName("");
                  setSheetNames([]);
                  setColumnMap({});
                  if (chosen) {
                    void runPreview({
                      nextFile: chosen,
                      nextSheet: "",
                      nextColumnMap: {},
                    });
                  }
                }}
              />
            </label>

            {mappings.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Mapeamento salvo"
                  value={selectedMappingId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedMappingId(id);
                    const found = mappings.find((m) => m.id === id);
                    if (found) {
                      setColumnMap(found.columnMap);
                      if (found.sheetName) setSheetName(found.sheetName);
                      if (file) {
                        void runPreview({
                          nextMappingId: id,
                          nextColumnMap: found.columnMap,
                          nextSheet: found.sheetName ?? sheetName,
                        });
                      }
                    }
                  }}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">Mapeamento automático</option>
                  {mappings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.sourceType})
                    </option>
                  ))}
                </select>
                {selectedMappingId && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => handleDeleteMapping(selectedMappingId)}
                    title="Remover mapeamento salvo"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            )}

            {sheetNames.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Aba:</span>
                <select
                  aria-label="Selecionar aba da planilha"
                  value={sheetName}
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSheetName(next);
                    void runPreview({ nextSheet: next });
                  }}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}

          {preview && (
            <div className="space-y-4">
              <div className="rounded-lg border p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    Mapeamento de colunas ({preview.headers.length} colunas)
                  </span>
                  <div className="flex items-center gap-2">
                    <Input
                      value={mappingName}
                      onChange={(e) => setMappingName(e.target.value)}
                      placeholder="Nome para salvar mapeamento"
                      className="h-8 w-52 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || !mappingName.trim()}
                      onClick={handleSaveMapping}
                    >
                      <Save className="size-3.5" />
                      Salvar
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {preview.headers.map((header) => (
                    <div
                      key={header}
                      className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono" title={header}>
                        {header}
                      </span>
                      <select
                        value={columnMap[header] ?? ""}
                        onChange={(e) => {
                          const nextMap = {
                            ...columnMap,
                            [header]: e.target.value,
                          };
                          setColumnMap(nextMap);
                          setPreviewDirty(true);
                        }}
                        className="h-7 max-w-[170px] rounded border border-input bg-background px-1.5 text-xs"
                      >
                        <option value="">Ignorar</option>
                        {CATALOG_IMPORT_TARGET_FIELDS.map((field) => (
                          <option key={field} value={field}>
                            {TARGET_FIELD_LABELS[field] ?? field}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                {preview.mappingErrors.length > 0 && (
                  <div className="mt-2 rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                    {preview.mappingErrors.join(" ")}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !file}
                  onClick={() => runPreview()}
                >
                  Atualizar prévia
                </Button>
                <Button
                  type="button"
                  disabled={
                    busy ||
                    !file ||
                    previewDirty ||
                    preview.mappingErrors.length > 0
                  }
                  onClick={() => handleEnqueueJob(false)}
                >
                  {busy ? "Enviando..." : "Confirmar e enfileirar importação"}
                </Button>
                {previewDirty && (
                  <span className="self-center text-xs text-amber-600 dark:text-amber-400">
                    Mapeamento alterado — atualize a prévia antes de confirmar.
                  </span>
                )}
              </div>

              <div className="rounded-lg border p-3">
                <p className="mb-2 text-xs text-muted-foreground">
                  Prévia (sem gravação): Total {preview.summary.totalRows} ·
                  Válidas {preview.summary.validRows} · Duplicadas{" "}
                  {preview.summary.duplicateRows} · Erros{" "}
                  {preview.summary.errorRows}
                </p>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b text-muted-foreground">
                        <th className="py-1.5 pr-2">Linha</th>
                        <th className="py-1.5 pr-2">Status</th>
                        <th className="py-1.5 pr-2">SKU</th>
                        <th className="py-1.5 pr-2">Produto</th>
                        <th className="py-1.5 pr-2">Preço normalizado</th>
                        <th className="py-1.5">Detalhes / Erros</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.slice(0, 50).map((row) => (
                        <tr
                          key={row.rowNumber}
                          className="border-b last:border-0"
                        >
                          <td className="py-1.5 pr-2 font-mono">
                            {row.rowNumber}
                          </td>
                          <td className="py-1.5 pr-2">
                            {row.dedupeStatus === "VALID" ? (
                              <Badge variant="secondary">
                                <CheckCircle2 className="mr-1 size-3" />
                                Válido
                              </Badge>
                            ) : (
                              <Badge variant="destructive">
                                <XCircle className="mr-1 size-3" />
                                {row.dedupeStatus === "DUPLICATE"
                                  ? "Duplicado"
                                  : "Erro"}
                              </Badge>
                            )}
                          </td>
                          <td className="py-1.5 pr-2 font-mono">
                            {row.sku ?? "—"}
                          </td>
                          <td className="py-1.5 pr-2 font-medium">
                            {row.productName}
                          </td>
                          <td className="py-1.5 pr-2">
                            {row.normalizedUnitPriceCents !== null
                              ? formatCents(row.normalizedUnitPriceCents)
                              : row.priceMode === "ON_QUOTE"
                                ? "Sob cotação"
                                : "—"}
                          </td>
                          <td className="py-1.5 text-muted-foreground">
                            {row.errors.length > 0 ? (
                              <span className="text-destructive">
                                {row.errors.join(" ")}
                              </span>
                            ) : (
                              "Pronto para publicação"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                Jobs de ingestão assíncrona
              </CardTitle>
              <CardDescription>
                Acompanhe estado, etapa, progresso e reprocessamento de lotes
                CSV/XLSX.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void loadMappingsAndJobs()}
            >
              <RefreshCw className="size-3.5" />
              Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {jobs.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nenhum job de ingestão registrado ainda.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 pr-3">Arquivo</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Etapa</th>
                    <th className="py-2 pr-3">Progresso</th>
                    <th className="py-2 pr-3">Resumo</th>
                    <th className="py-2 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-medium">
                        {job.sourceFilename}
                        {job.sheetName ? ` (${job.sheetName})` : ""}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge
                          variant={
                            job.status === "COMPLETED"
                              ? "secondary"
                              : job.status === "FAILED" ||
                                  job.status === "PARTIAL_FAILURE"
                                ? "destructive"
                                : "outline"
                          }
                        >
                          {JOB_STATUS_LABELS[job.status]}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 font-mono">{job.stage}</td>
                      <td className="py-2 pr-3">
                        {job.processedRows}/{job.totalRows} (pub:{" "}
                        {job.publishedRows}, err: {job.errorRows}, dup:{" "}
                        {job.duplicateRows})
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {job.errorSummary ?? "—"}
                      </td>
                      <td className="py-2 text-right">
                        {job.errorRows > 0 &&
                          job.status !== "QUEUED" &&
                          job.status !== "RUNNING" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleReprocessJob(job.id)}
                            >
                              <RotateCcw className="size-3" />
                              Reprocessar erros
                            </Button>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
