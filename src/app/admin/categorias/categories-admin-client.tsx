"use client";

import { useMemo, useState } from "react";
import { FolderTree, Pencil, Plus, Trash2 } from "lucide-react";
import { RestrictedBadge } from "@/components/restricted-badge";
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
import type { AttributeSchema } from "@/db/schema/catalog";
import {
  buildCategoryTree,
  slugify,
  type CategoryRecord,
  type CategoryTreeNode,
} from "@/modules/catalog/categories";
import {
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  type DocumentType,
} from "@/modules/compliance/restriction";

type SegmentOption = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isRegulated: boolean;
};

type AttributeDraft = {
  key: string;
  label: string;
  type: "text" | "number" | "boolean" | "select";
  required: boolean;
  optionsText: string;
  unit: string;
};

function schemaToDrafts(schema: AttributeSchema): AttributeDraft[] {
  return Object.entries(schema).map(([key, def]) => ({
    key,
    label: def.label,
    type: def.type,
    required: Boolean(def.required),
    optionsText: def.options?.join(", ") ?? "",
    unit: def.unit ?? "",
  }));
}

const ATTRIBUTE_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const ATTRIBUTE_KEY_RULE =
  "use apenas letras, números e sublinhado, começando por uma letra";

function draftsToSchema(
  drafts: AttributeDraft[],
): { schema: AttributeSchema } | { error: string } {
  const fields = new Map<string, AttributeSchema[string]>();
  for (const [index, draft] of drafts.entries()) {
    const key = draft.key.trim();
    const label = draft.label.trim();
    if (!key || !label) {
      return { error: `Preencha a chave e o rótulo do atributo ${index + 1}.` };
    }
    if (!ATTRIBUTE_KEY_PATTERN.test(key)) {
      return {
        error: `A chave "${key}" do atributo ${index + 1} é inválida: ${ATTRIBUTE_KEY_RULE}.`,
      };
    }
    if (fields.has(key)) {
      return {
        error: `A chave "${key}" está repetida. Use uma chave diferente para cada atributo.`,
      };
    }
    fields.set(key, {
      label,
      type: draft.type,
      ...(draft.required ? { required: true } : {}),
      ...(draft.type === "select"
        ? {
            options: draft.optionsText
              .split(",")
              .map((o) => o.trim())
              .filter(Boolean),
          }
        : {}),
      ...(draft.unit.trim() ? { unit: draft.unit.trim() } : {}),
    });
  }
  return { schema: Object.fromEntries(fields) };
}

function categorySaveErrorMessage(data: unknown): string {
  const error = (
    data as {
      error?: {
        message?: unknown;
        details?: { path?: unknown; message?: unknown }[];
      };
    }
  )?.error;
  const attributeIssue = error?.details?.find(
    (detail) =>
      typeof detail.path === "string" &&
      detail.path.startsWith("attributeSchema") &&
      typeof detail.message === "string",
  );
  if (attributeIssue && typeof attributeIssue.message === "string") {
    return attributeIssue.message;
  }
  return typeof error?.message === "string"
    ? error.message
    : "Erro ao salvar categoria.";
}

export function CategoriesAdminClient({
  initialSegments,
  initialCategories,
}: {
  initialSegments: SegmentOption[];
  initialCategories: CategoryRecord[];
}) {
  const [segments] = useState<SegmentOption[]>(initialSegments);
  const [categories, setCategories] =
    useState<CategoryRecord[]>(initialCategories);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [segmentId, setSegmentId] = useState<string>(
    initialSegments[0]?.id ?? "",
  );
  const [parentId, setParentId] = useState<string>("");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [restrictionLevel, setRestrictionLevel] = useState<
    "NONE" | "RESTRICTED"
  >("NONE");
  const [requiredDocs, setRequiredDocs] = useState<DocumentType[]>([]);
  const [attributes, setAttributes] = useState<AttributeDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const treeBySegment = useMemo(() => {
    return segments.map((seg) => ({
      segment: seg,
      tree: buildCategoryTree(
        categories.filter((c) => c.segmentId === seg.id),
      ) as CategoryTreeNode[],
    }));
  }, [segments, categories]);

  const parentOptions = useMemo(() => {
    return categories.filter(
      (c) => c.segmentId === segmentId && c.id !== editingId,
    );
  }, [categories, segmentId, editingId]);

  const resetForm = (nextSegmentId = segmentId) => {
    setEditingId(null);
    setSegmentId(nextSegmentId || segments[0]?.id || "");
    setParentId("");
    setName("");
    setSlug("");
    setRestrictionLevel("NONE");
    setRequiredDocs([]);
    setAttributes([]);
  };

  const refreshCategories = async () => {
    const res = await fetch("/api/categories", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      setCategories(data.categories);
    }
  };

  const startEdit = (cat: CategoryRecord) => {
    setEditingId(cat.id);
    setSegmentId(cat.segmentId);
    setParentId(cat.parentId ?? "");
    setName(cat.name);
    setSlug(cat.slug);
    setRestrictionLevel(cat.restrictionLevel);
    setRequiredDocs([...cat.requiredBuyerDocTypes]);
    setAttributes(schemaToDrafts(cat.attributeSchema));
    setFeedback(null);
  };

  const toggleDoc = (doc: DocumentType) => {
    setRequiredDocs((prev) =>
      prev.includes(doc) ? prev.filter((d) => d !== doc) : [...prev, doc],
    );
  };

  const addAttributeRow = () => {
    setAttributes((prev) => [
      ...prev,
      {
        key: "",
        label: "",
        type: "text",
        required: false,
        optionsText: "",
        unit: "",
      },
    ]);
  };

  const updateAttributeRow = (
    index: number,
    patch: Partial<AttributeDraft>,
  ) => {
    setAttributes((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)),
    );
  };

  const removeAttributeRow = (index: number) => {
    setAttributes((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const attributeSchema = draftsToSchema(attributes);
    if ("error" in attributeSchema) {
      setFeedback({ type: "error", message: attributeSchema.error });
      return;
    }
    setSaving(true);
    setFeedback(null);

    try {
      const payload = {
        segmentId,
        parentId: parentId || null,
        name: name.trim(),
        slug: slug.trim() || slugify(name),
        restrictionLevel,
        requiredBuyerDocTypes:
          restrictionLevel === "RESTRICTED" ? requiredDocs : [],
        attributeSchema: attributeSchema.schema,
      };

      const url = editingId
        ? `/api/categories/${editingId}`
        : "/api/categories";
      const method = editingId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: categorySaveErrorMessage(data),
        });
        return;
      }

      await refreshCategories();
      const incompatibleCount = Number(
        data?.category?.incompatibleProductCount ?? 0,
      );
      setFeedback({
        type: "success",
        message: editingId
          ? incompatibleCount > 0
            ? `Categoria "${data.category.name}" atualizada. ${incompatibleCount} produto(s) preexistente(s) sinalizado(s) com atributos incompatíveis.`
            : `Categoria "${data.category.name}" atualizada.`
          : `Categoria "${data.category.name}" criada.`,
      });
      resetForm(segmentId);
    } catch {
      setFeedback({
        type: "error",
        message: "Falha de rede ao salvar categoria.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cat: CategoryRecord) => {
    setFeedback(null);
    const res = await fetch(`/api/categories/${cat.id}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({
        type: "error",
        message:
          data?.error?.message ??
          "Não foi possível remover esta categoria (verifique se possui subcategorias ou produtos).",
      });
      return;
    }
    if (editingId === cat.id) resetForm();
    await refreshCategories();
    setFeedback({
      type: "success",
      message: `Categoria "${cat.name}" removida.`,
    });
  };

  const renderTreeNodes = (nodes: CategoryTreeNode[], nested = false) => (
    <ul className={nested ? "ml-5 space-y-2" : "space-y-2"}>
      {nodes.map((node) => (
        <li key={node.id} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2 text-sm">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{node.name}</span>
                <code className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  {node.slug}
                </code>
                {node.restrictionLevel === "RESTRICTED" && (
                  <RestrictedBadge requiredDocs={node.requiredBuyerDocTypes} />
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {Object.keys(node.attributeSchema).length} atributo(s)
                {Object.keys(node.attributeSchema).length > 0
                  ? `: ${Object.values(node.attributeSchema)
                      .map((a) => (a.required ? `${a.label}*` : a.label))
                      .join(", ")}`
                  : ""}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => startEdit(node)}
                title="Editar categoria"
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => handleDelete(node)}
                title="Excluir categoria"
              >
                <Trash2 className="size-3.5 text-destructive" />
              </Button>
            </div>
          </div>
          {node.children.length > 0 && renderTreeNodes(node.children, true)}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        {treeBySegment.map(({ segment, tree }) => (
          <Card key={segment.id}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FolderTree className="size-4 text-primary" />
                  {segment.name}
                </CardTitle>
                <Badge
                  variant={segment.isRegulated ? "destructive" : "secondary"}
                >
                  {segment.isRegulated ? "Segmento regulado" : "Segmento comum"}
                </Badge>
              </div>
              {segment.description && (
                <CardDescription>{segment.description}</CardDescription>
              )}
            </CardHeader>
            <CardContent>
              {tree.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma categoria cadastrada neste segmento.
                </p>
              ) : (
                renderTreeNodes(tree)
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="lg:col-span-5">
        <Card className="sticky top-6">
          <CardHeader>
            <CardTitle className="text-base">
              {editingId ? "Editar categoria" : "Nova categoria"}
            </CardTitle>
            <CardDescription>
              Defina hierarquia, atributos JSONB e regras opcionais de venda
              restrita.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {feedback && (
                <div
                  role={feedback.type === "error" ? "alert" : "status"}
                  className={
                    feedback.type === "error"
                      ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                      : "rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-primary"
                  }
                >
                  {feedback.message}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Segmento
                </label>
                <select
                  value={segmentId}
                  disabled={Boolean(editingId)}
                  onChange={(e) => {
                    setSegmentId(e.target.value);
                    setParentId("");
                  }}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none disabled:opacity-60"
                >
                  {segments.map((seg) => (
                    <option key={seg.id} value={seg.id}>
                      {seg.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Categoria pai (opcional)
                </label>
                <select
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none"
                >
                  <option value="">Raiz do segmento</option>
                  {parentOptions.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Nome
                  </label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => {
                      const next = e.target.value;
                      setName(next);
                      if (!editingId) setSlug(slugify(next));
                    }}
                    placeholder="Ex.: Antibióticos"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Slug
                  </label>
                  <Input
                    required
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="antibioticos"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg border p-3">
                <label className="block text-xs font-medium text-muted-foreground">
                  Restrição de venda
                </label>
                <div className="flex gap-4 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="restrictionLevel"
                      checked={restrictionLevel === "NONE"}
                      onChange={() => {
                        setRestrictionLevel("NONE");
                        setRequiredDocs([]);
                      }}
                    />
                    Venda livre (NONE)
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="restrictionLevel"
                      checked={restrictionLevel === "RESTRICTED"}
                      onChange={() => setRestrictionLevel("RESTRICTED")}
                    />
                    Venda restrita (RESTRICTED)
                  </label>
                </div>

                {restrictionLevel === "RESTRICTED" && (
                  <div className="space-y-1.5 pt-2">
                    <p className="text-xs text-muted-foreground">
                      Documentos exigidos do comprador:
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {DOCUMENT_TYPES.map((doc) => (
                        <label
                          key={doc}
                          className="flex items-center gap-1.5 rounded border px-2 py-1"
                        >
                          <input
                            type="checkbox"
                            checked={requiredDocs.includes(doc)}
                            onChange={() => toggleDoc(doc)}
                          />
                          {DOCUMENT_TYPE_LABELS[doc]}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Atributos técnicos (attribute_schema JSONB)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={addAttributeRow}
                  >
                    <Plus className="size-3" />
                    Adicionar atributo
                  </Button>
                </div>

                {attributes.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nenhum atributo configurado. Adicione campos como princípio
                    ativo, espécie, gramatura ou volume.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {attributes.map((attr, idx) => (
                      <div
                        key={idx}
                        className="space-y-2 rounded-md bg-muted/40 p-2"
                      >
                        <div className="grid grid-cols-12 gap-1.5">
                          <Input
                            className="col-span-4 h-7 text-xs"
                            placeholder="chave (ex: especie)"
                            value={attr.key}
                            onChange={(e) =>
                              updateAttributeRow(idx, { key: e.target.value })
                            }
                          />
                          <Input
                            className="col-span-4 h-7 text-xs"
                            placeholder="Label"
                            value={attr.label}
                            onChange={(e) =>
                              updateAttributeRow(idx, { label: e.target.value })
                            }
                          />
                          <select
                            value={attr.type}
                            onChange={(e) =>
                              updateAttributeRow(idx, {
                                type: e.target.value as AttributeDraft["type"],
                              })
                            }
                            className="col-span-3 h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                          >
                            <option value="text">Texto</option>
                            <option value="number">Número</option>
                            <option value="boolean">Sim/Não</option>
                            <option value="select">Lista</option>
                          </select>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="col-span-1"
                            onClick={() => removeAttributeRow(idx)}
                          >
                            <Trash2 className="size-3 text-destructive" />
                          </Button>
                        </div>
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={attr.required}
                            onChange={(e) =>
                              updateAttributeRow(idx, {
                                required: e.target.checked,
                              })
                            }
                          />
                          Campo obrigatório
                        </label>
                        {attr.type === "select" && (
                          <Input
                            className="h-7 text-xs"
                            placeholder="Opções separadas por vírgula (ex: P, M, G)"
                            value={attr.optionsText}
                            onChange={(e) =>
                              updateAttributeRow(idx, {
                                optionsText: e.target.value,
                              })
                            }
                          />
                        )}
                        {attr.type === "number" && (
                          <Input
                            className="h-7 text-xs"
                            placeholder="Unidade opcional (ex: g/m², ml)"
                            value={attr.unit}
                            onChange={(e) =>
                              updateAttributeRow(idx, { unit: e.target.value })
                            }
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={saving} className="flex-1">
                  {saving
                    ? "Salvando..."
                    : editingId
                      ? "Salvar alterações"
                      : "Criar categoria"}
                </Button>
                {editingId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => resetForm()}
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
  );
}
