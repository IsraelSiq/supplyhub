"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { BRAZILIAN_STATES } from "@/modules/catalog/coverage";
import { BASE_UNITS, type BaseUnit } from "@/modules/catalog/units";
import { control, errorText, panel, requestJson } from "./client";

type BasketRow = {
  productId?: string;
  description: string;
  notes?: string;
  unit: BaseUnit;
  quantity: number;
};
type Product = { id: string; name: string; unit: BaseUnit; category: string };
type Match = {
  maxSuppliers: number;
  suppliers: { id: string; name: string; exact: number; matched: number }[];
};
type Sent = {
  id: string;
  invites: {
    supplierName: string;
    whatsAppUrl: string;
    emailQueued?: boolean;
  }[];
};
const freeItem: BasketRow = { description: "", unit: "UN", quantity: 1 };

export function BasketForm({
  initial,
  categories,
}: {
  initial: {
    draftId?: string;
    title: string;
    cep: string;
    state: string;
    city: string;
    notes?: string;
    items: BasketRow[];
    preferredSupplier?: { id: string; name: string };
  };
  categories: { id: string; name: string }[];
}) {
  const [items, setItems] = useState<
    (BasketRow & { key: number; categoryId?: string })[]
  >(initial.items.map((item, i) => ({ ...item, key: i })));
  const [key, setKey] = useState(initial.items.length);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [productHint, setProductHint] = useState("");
  const [match, setMatch] = useState<Match>();
  const [sent, setSent] = useState<Sent>();
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<"TARGETED" | "BROADCAST">("TARGETED");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const preferredSupplier = items.some(
    (item) => item.productId && item.productId === initial.items[0]?.productId,
  )
    ? initial.preferredSupplier
    : undefined;
  const preferredIsEligible = match?.suppliers.some(
    (supplier) => supplier.id === preferredSupplier?.id,
  );

  function add(item: BasketRow) {
    setItems([...items, { ...item, key }]);
    setKey(key + 1);
    setMatch(undefined);
  }

  async function search() {
    setProductHint("");
    try {
      const { products } = await requestJson<{ products: Product[] }>(
        `/api/rfqs/products?q=${encodeURIComponent(query)}`,
      );
      setProducts(products);
      if (!products.length)
        setProductHint(
          "Nenhum produto encontrado. Tente outro nome ou adicione um item livre.",
        );
    } catch (error) {
      setProductHint(errorText(error));
    }
  }

  function update(
    rowKey: number,
    fields: Partial<BasketRow> & { categoryId?: string },
  ) {
    setItems(
      items.map((item) =>
        item.key === rowKey ? { ...item, ...fields } : item,
      ),
    );
    setMatch(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const basket = {
      cep: String(form.get("cep")),
      state: String(form.get("state")) || undefined,
      city: String(form.get("city")).trim() || undefined,
      items: items.map(({ key: rowKey, ...item }) => {
        void rowKey;
        return item;
      }),
    };
    setError("");
    setPending(true);
    try {
      if (!match) {
        const nextMatch = await requestJson<Match>(
          "/api/rfqs/match",
          "POST",
          basket,
        );
        setMatch(nextMatch);
        setSelected(
          preferredSupplier &&
            nextMatch.suppliers.some(({ id }) => id === preferredSupplier.id)
            ? [preferredSupplier.id]
            : [],
        );
      } else {
        setSent(
          await requestJson<Sent>("/api/rfqs", "POST", {
            ...basket,
            title: form.get("title"),
            notes: form.get("notes"),
            draftId: initial.draftId,
            deadlineAt: new Date(String(form.get("deadline"))).toISOString(),
            mode,
            supplierIds: selected,
          }),
        );
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  if (sent)
    return (
      <section className={`${panel} space-y-3`}>
        <h2 className="text-xl font-semibold">
          Cotação enviada para {sent.invites.length} fornecedor(es)
        </h2>
        <p className="text-muted-foreground">
          Os convites por e-mail foram enfileirados para os fornecedores com
          endereço cadastrado. Você também pode avisar pelo WhatsApp.
        </p>
        <ul className="space-y-2">
          {sent.invites.map((invite) => (
            <li key={invite.whatsAppUrl} className="space-y-0.5">
              <a
                href={invite.whatsAppUrl}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Enviar WhatsApp · {invite.supplierName}
              </a>
              {invite.emailQueued === false && (
                <p className="text-xs text-destructive">
                  Fornecedor sem e-mail cadastrado — avise pelo link de
                  WhatsApp.
                </p>
              )}
            </li>
          ))}
        </ul>
        <Link href={`/cotacoes/${sent.id}`} className={buttonVariants()}>
          Acompanhar cotação
        </Link>
      </section>
    );

  return (
    <form onSubmit={submit} className="space-y-5">
      {preferredSupplier && (
        <p className="text-sm text-muted-foreground">
          Fornecedor da oferta: <strong>{preferredSupplier.name}</strong>.
          {match && !preferredIsEligible
            ? " Este fornecedor não é elegível para a cesta e o local de entrega informados."
            : " Se for elegível para a entrega, ele será pré-selecionado."}
        </p>
      )}
      <fieldset
        className={`${panel} grid gap-4 md:grid-cols-2`}
        disabled={pending}
      >
        <label>
          Título
          <input
            className={control}
            name="title"
            required
            maxLength={120}
            defaultValue={initial.title}
          />
        </label>
        <label>
          Prazo para resposta
          <input
            className={control}
            type="datetime-local"
            name="deadline"
            required
          />
        </label>
        <label>
          CEP de entrega
          <input
            className={control}
            name="cep"
            required
            defaultValue={initial.cep}
            onChange={() => setMatch(undefined)}
            placeholder="01001-000"
            pattern="[0-9]{5}-?[0-9]{3}"
          />
        </label>
        <label>
          UF
          <select
            className={control}
            name="state"
            defaultValue={initial.state}
            onChange={() => setMatch(undefined)}
          >
            <option value="">Identificar pelo CEP</option>
            {BRAZILIAN_STATES.map((uf) => (
              <option key={uf}>{uf}</option>
            ))}
          </select>
        </label>
        <label>
          Cidade
          <input
            className={control}
            name="city"
            defaultValue={initial.city}
            onChange={() => setMatch(undefined)}
            maxLength={100}
          />
          <small className="text-muted-foreground">
            Necessária quando houver fornecedores com cobertura municipal.
          </small>
        </label>
        <label>
          Observações (opcional)
          <textarea
            className={control}
            name="notes"
            maxLength={2000}
            defaultValue={initial.notes}
          />
        </label>
      </fieldset>
      <fieldset className={`${panel} space-y-4`} disabled={pending}>
        <h2 className="text-xl font-semibold">Cesta de produtos</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-48 grow">
            Buscar no catálogo
            <input
              className={control}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void search();
                }
              }}
              placeholder="Nome do produto ou EAN"
            />
          </label>
          <Button type="button" variant="outline" onClick={search}>
            Buscar
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => add(freeItem)}
            disabled={items.length >= 20}
          >
            Adicionar item livre
          </Button>
        </div>
        {productHint && <p role="status">{productHint}</p>}
        {!!products.length && (
          <ul className="divide-y rounded-md border">
            {products.map((product) => (
              <li
                key={product.id}
                className="flex items-center justify-between gap-3 p-2"
              >
                <span>
                  {product.name}{" "}
                  <small className="text-muted-foreground">
                    · {product.category}
                  </small>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={items.length >= 20}
                  onClick={() =>
                    add({
                      productId: product.id,
                      description: product.name,
                      unit: product.unit,
                      quantity: 1,
                    })
                  }
                >
                  Adicionar
                </Button>
              </li>
            ))}
          </ul>
        )}
        {!items.length && (
          <p className="text-muted-foreground">
            Busque um produto ou adicione um item livre para começar.
          </p>
        )}
        {items.map((item, i) => (
          <div
            key={item.key}
            className="grid items-end gap-2 rounded-md border p-3 md:grid-cols-[2fr_1fr_1fr_auto]"
          >
            {item.productId ? (
              <p className="self-center font-medium">
                {i + 1}. {item.description}
              </p>
            ) : (
              <label>
                Item {i + 1}
                <input
                  className={control}
                  value={item.description}
                  required
                  maxLength={240}
                  onChange={(e) =>
                    update(item.key, { description: e.target.value })
                  }
                />
              </label>
            )}
            <label>
              Quantidade
              <input
                className={control}
                type="number"
                min="0.001"
                max="100000000"
                step="0.001"
                required
                value={item.quantity || ""}
                onChange={(e) =>
                  update(item.key, { quantity: Number(e.target.value) })
                }
              />
            </label>
            <label>
              Unidade base
              <select
                className={control}
                value={item.unit}
                disabled={!!item.productId}
                onChange={(e) =>
                  update(item.key, { unit: e.target.value as BaseUnit })
                }
              >
                {BASE_UNITS.map((unit) => (
                  <option key={unit}>{unit}</option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setItems(items.filter((row) => row.key !== item.key));
                setMatch(undefined);
              }}
            >
              Remover
            </Button>
            {!item.productId && (
              <label className="md:col-span-3">
                Categoria para encontrar fornecedores (opcional)
                <select
                  className={control}
                  value={item.categoryId ?? ""}
                  onChange={(e) =>
                    update(item.key, {
                      categoryId: e.target.value || undefined,
                    })
                  }
                >
                  <option value="">
                    Qualquer categoria na região de entrega
                  </option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        ))}
      </fieldset>
      {match && (
        <fieldset className={`${panel} space-y-3`} disabled={pending}>
          <h2 className="text-xl font-semibold">
            Fornecedores elegíveis: {match.suppliers.length}
          </h2>
          <p className="text-sm text-muted-foreground">
            Limite de {match.maxSuppliers} convites por cotação. O envio para
            todos prioriza correspondências exatas de produto, depois cobertura
            da cesta.
          </p>
          <div className="flex flex-wrap gap-4">
            <label>
              <input
                type="radio"
                name="mode"
                checked={mode === "TARGETED"}
                onChange={() => setMode("TARGETED")}
              />{" "}
              Selecionar fornecedores
            </label>
            <label>
              <input
                type="radio"
                name="mode"
                checked={mode === "BROADCAST"}
                onChange={() => setMode("BROADCAST")}
              />{" "}
              Todos os elegíveis (até {match.maxSuppliers})
            </label>
          </div>
          <ul className="divide-y">
            {match.suppliers.map((supplier, i) => (
              <li key={supplier.id} className="py-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={
                      mode === "BROADCAST"
                        ? i < match.maxSuppliers
                        : selected.includes(supplier.id)
                    }
                    disabled={
                      mode === "BROADCAST" ||
                      (selected.length >= match.maxSuppliers &&
                        !selected.includes(supplier.id))
                    }
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, supplier.id]
                          : selected.filter((id) => id !== supplier.id),
                      )
                    }
                  />
                  {supplier.name}{" "}
                  <small className="text-muted-foreground">
                    · {supplier.matched}/{items.length} itens ({supplier.exact}{" "}
                    exatos)
                  </small>
                </label>
              </li>
            ))}
          </ul>
          {!match.suppliers.length && (
            <p>Nenhum fornecedor atende a cesta e o local de entrega.</p>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button
        disabled={
          pending ||
          !items.length ||
          (!!match &&
            (!match.suppliers.length ||
              (mode === "TARGETED" && !selected.length)))
        }
        type="submit"
      >
        {pending
          ? "Aguarde…"
          : match
            ? "Enviar cotação"
            : "Ver fornecedores elegíveis"}
      </Button>
    </form>
  );
}
