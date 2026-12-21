"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { BRAZILIAN_STATES } from "@/modules/catalog/coverage";
import { BASE_UNITS, type BaseUnit } from "@/modules/catalog/units";
import { control, errorText, panel, requestJson } from "@/modules/rfq/client";
import type { RequisitionUrgency } from "./input";
import { URGENCY_LABELS } from "./labels";

export type RequisitionFormItem = {
  productId?: string;
  description: string;
  specifications: string;
  quantity: string;
  unit: BaseUnit;
};

type CatalogOption = {
  id: string;
  name: string;
  unit: BaseUnit;
};

type Props = {
  mode: "create" | "edit";
  requisitionId?: string;
  initial: {
    title: string;
    justification: string;
    costCenter: string;
    urgency: RequisitionUrgency;
    deliveryCep: string;
    deliveryState: string;
    deliveryCity: string;
    items: RequisitionFormItem[];
  };
};

const emptyItem = (): RequisitionFormItem => ({
  description: "",
  specifications: "",
  quantity: "1",
  unit: "UN",
});

export function RequisitionForm({ mode, requisitionId, initial }: Props) {
  const router = useRouter();
  const [title, setTitle] = useState(initial.title);
  const [justification, setJustification] = useState(initial.justification);
  const [costCenter, setCostCenter] = useState(initial.costCenter);
  const [urgency, setUrgency] = useState<RequisitionUrgency>(initial.urgency);
  const [deliveryCep, setDeliveryCep] = useState(initial.deliveryCep);
  const [deliveryState, setDeliveryState] = useState(initial.deliveryState);
  const [deliveryCity, setDeliveryCity] = useState(initial.deliveryCity);
  const [items, setItems] = useState<RequisitionFormItem[]>(
    initial.items.length ? initial.items : [emptyItem()],
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function searchProducts() {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const data = await requestJson<{ products: CatalogOption[] }>(
        `/api/rfqs/products?q=${encodeURIComponent(query.trim())}`,
      );
      setResults(data.products ?? []);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSearching(false);
    }
  }

  function addCatalogItem(product: CatalogOption) {
    if (items.some((item) => item.productId === product.id)) {
      setError("Este produto já está na lista; ajuste a quantidade.");
      return;
    }
    setError(null);
    setItems((current) => [
      ...current.filter((item) => item.productId || item.description.trim()),
      {
        productId: product.id,
        description: product.name,
        specifications: "",
        quantity: "1",
        unit: product.unit,
      },
    ]);
    setResults([]);
    setQuery("");
  }

  function updateItem(index: number, patch: Partial<RequisitionFormItem>) {
    setItems((current) =>
      current.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function removeItem(index: number) {
    setItems((current) =>
      current.length === 1
        ? [emptyItem()]
        : current.filter((_, idx) => idx !== index),
    );
  }

  async function save(submitAfter: boolean) {
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title,
        justification,
        costCenter: costCenter.trim() || undefined,
        urgency,
        deliveryCep: deliveryCep.trim() || undefined,
        deliveryState: deliveryState || undefined,
        deliveryCity: deliveryCity.trim() || undefined,
        items: items.map((item) => ({
          productId: item.productId || undefined,
          description: item.description,
          specifications: item.specifications.trim() || undefined,
          quantity: Number(item.quantity.replace(",", ".")),
          unit: item.unit,
        })),
        ...(mode === "create" ? { submit: submitAfter } : {}),
      };

      const url =
        mode === "edit" && requisitionId
          ? `/api/requisitions/${requisitionId}`
          : "/api/requisitions";
      const data = await requestJson<{ id: string }>(
        url,
        mode === "edit" ? "PATCH" : "POST",
        payload,
      );
      if (mode === "edit" && submitAfter) {
        await requestJson(`/api/requisitions/${data.id}/submit`, "POST");
      }
      router.push(`/requisicoes/${data.id}`);
      router.refresh();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save(false);
      }}
    >
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      <section className={`${panel} space-y-4`}>
        <h2 className="text-lg font-semibold">Contexto empresarial</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className="font-medium">Título da requisição *</span>
            <input
              className={control}
              required
              minLength={3}
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Ex.: Reposição de luvas e insumos de laboratório"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Centro de custo (opcional)</span>
            <input
              className={control}
              maxLength={120}
              value={costCenter}
              onChange={(event) => setCostCenter(event.target.value)}
              placeholder="Ex.: CC-204 · Operações"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Urgência</span>
            <select
              className={control}
              value={urgency}
              onChange={(event) =>
                setUrgency(event.target.value as RequisitionUrgency)
              }
            >
              {(Object.keys(URGENCY_LABELS) as RequisitionUrgency[]).map(
                (value) => (
                  <option key={value} value={value}>
                    {URGENCY_LABELS[value]}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className="font-medium">Justificativa *</span>
            <textarea
              className={`${control} min-h-24`}
              required
              minLength={5}
              maxLength={2000}
              value={justification}
              onChange={(event) => setJustification(event.target.value)}
              placeholder="Explique a necessidade operacional, impacto ou projeto atendido."
            />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className="font-medium">CEP de entrega (opcional)</span>
            <input
              className={control}
              maxLength={9}
              value={deliveryCep}
              onChange={(event) => setDeliveryCep(event.target.value)}
              placeholder="01001-000"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">UF</span>
            <select
              className={control}
              value={deliveryState}
              onChange={(event) => setDeliveryState(event.target.value)}
            >
              <option value="">Usar UF da empresa</option>
              {BRAZILIAN_STATES.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Cidade</span>
            <input
              className={control}
              maxLength={100}
              value={deliveryCity}
              onChange={(event) => setDeliveryCity(event.target.value)}
              placeholder="São Paulo"
            />
          </label>
        </div>
      </section>

      <section className={`${panel} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Itens solicitados</h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setItems((current) => [...current, emptyItem()])}
          >
            Adicionar item livre
          </Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            className={`${control} max-w-md flex-1`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar produto no catálogo canônico..."
          />
          <Button
            type="button"
            variant="secondary"
            disabled={searching}
            onClick={() => void searchProducts()}
          >
            {searching ? "Buscando..." : "Buscar no catálogo"}
          </Button>
        </div>

        {results.length > 0 && (
          <ul className="divide-y rounded-md border text-sm">
            {results.map((product) => (
              <li
                key={product.id}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <span>
                  {product.name}{" "}
                  <span className="text-muted-foreground">
                    ({product.unit})
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => addCatalogItem(product)}
                >
                  Adicionar
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-4">
          {items.map((item, index) => (
            <div
              key={`${item.productId ?? "free"}-${index}`}
              className="space-y-3 rounded-md border p-3"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {item.productId
                    ? "Item do catálogo"
                    : `Item livre #${index + 1}`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeItem(index)}
                >
                  Remover
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-6">
                <label className="space-y-1 text-sm sm:col-span-3">
                  <span className="font-medium">Descrição *</span>
                  <input
                    className={control}
                    required
                    value={item.description}
                    readOnly={Boolean(item.productId)}
                    onChange={(event) =>
                      updateItem(index, { description: event.target.value })
                    }
                    placeholder="Nome ou descrição do item"
                  />
                </label>
                <label className="space-y-1 text-sm sm:col-span-2">
                  <span className="font-medium">Quantidade *</span>
                  <input
                    className={control}
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={item.quantity}
                    onChange={(event) =>
                      updateItem(index, { quantity: event.target.value })
                    }
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span className="font-medium">Unidade</span>
                  <select
                    className={control}
                    value={item.unit}
                    disabled={Boolean(item.productId)}
                    onChange={(event) =>
                      updateItem(index, {
                        unit: event.target.value as BaseUnit,
                      })
                    }
                  >
                    {BASE_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-sm sm:col-span-6">
                  <span className="font-medium">
                    Especificações técnicas (opcional)
                  </span>
                  <input
                    className={control}
                    maxLength={1000}
                    value={item.specifications}
                    onChange={(event) =>
                      updateItem(index, { specifications: event.target.value })
                    }
                    placeholder="Marca equivalente, tamanho, prazo ou observações técnicas"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={saving}>
          {saving ? "Salvando..." : "Salvar rascunho"}
        </Button>
        <Button type="button" disabled={saving} onClick={() => void save(true)}>
          {saving ? "Enviando..." : "Salvar e enviar para aprovação"}
        </Button>
      </div>
    </form>
  );
}
