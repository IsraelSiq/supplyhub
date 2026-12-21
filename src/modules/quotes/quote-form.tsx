"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  control,
  dateTime,
  errorText,
  panel,
  requestJson,
} from "@/modules/rfq/client";
import { availability, freight, payments } from "./labels";
import type { readInvitation } from "./service";

type Invite = Omit<Awaited<ReturnType<typeof readInvitation>>, "rfqId">;
type State = keyof typeof availability;
type Freight = keyof typeof freight;

function CentInput({
  name,
  label,
  required = false,
}: {
  name: string;
  label: string;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        className={control}
        type="number"
        name={name}
        min="0"
        max="10000000"
        step="0.01"
        required={required}
      />
    </label>
  );
}

function ItemFields({ item }: { item: Invite["items"][number] }) {
  const [state, setState] = useState<State>("AVAILABLE");
  const [tiers, setTiers] = useState<number[]>([]);
  const [key, setKey] = useState(0);
  const id = item.id;
  return (
    <fieldset className={`${panel} space-y-3`}>
      <h2 className="text-lg font-semibold">
        {item.description}{" "}
        <span className="text-sm font-normal text-muted-foreground">
          · {Number(item.quantity)} {item.unit}
        </span>
      </h2>
      <label>
        Disponibilidade
        <select
          className={control}
          name={`${id}:state`}
          value={state}
          onChange={(e) => setState(e.target.value as State)}
        >
          {Object.entries(availability).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {state === "EQUIVALENT" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            Descrição do equivalente
            <input
              className={control}
              required
              maxLength={240}
              name={`${id}:equivalent`}
            />
          </label>
          <label>
            Marca do equivalente
            <input
              className={control}
              required
              maxLength={240}
              name={`${id}:brand`}
            />
          </label>
        </div>
      )}
      {state !== "UNAVAILABLE" && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <label>
              Embalagem / unidade de venda
              <input
                className={control}
                defaultValue={item.unit}
                maxLength={32}
                required
                name={`${id}:packUnit`}
              />
            </label>
            <label>
              {item.unit} por embalagem
              <input
                className={control}
                type="number"
                min="0.001"
                max="100000000"
                step="0.001"
                defaultValue="1"
                required
                name={`${id}:factor`}
              />
            </label>
            <CentInput
              name={`${id}:price`}
              label="Preço por embalagem (R$)"
              required
            />
          </div>
          {tiers.map((tier) => (
            <div
              key={tier}
              className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-2 md:grid-cols-4"
            >
              <input type="hidden" name={`${id}:tier`} value={tier} />
              <label>
                Mínimo de embalagens
                <input
                  className={control}
                  type="number"
                  min="1"
                  max="1000000000"
                  required
                  name={`${id}:${tier}:min`}
                />
              </label>
              <label>
                Máximo (vazio: sem limite)
                <input
                  className={control}
                  type="number"
                  min="1"
                  max="1000000000"
                  name={`${id}:${tier}:max`}
                />
              </label>
              <CentInput
                name={`${id}:${tier}:price`}
                label="Preço na faixa (R$)"
                required
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => setTiers(tiers.filter((n) => n !== tier))}
              >
                Remover faixa
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={tiers.length >= 10}
            onClick={() => {
              setTiers([...tiers, key]);
              setKey(key + 1);
            }}
          >
            Adicionar faixa de quantidade
          </Button>
        </>
      )}
    </fieldset>
  );
}

function PaymentFields({
  id,
  remove,
  canRemove,
}: {
  id: number;
  remove: () => void;
  canRemove: boolean;
}) {
  const [method, setMethod] = useState<keyof typeof payments>("PIX");
  return (
    <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 md:grid-cols-3">
      <input type="hidden" name="payment" value={id} />
      <label>
        Forma de pagamento
        <select
          className={control}
          name={`payment:${id}:method`}
          value={method}
          onChange={(e) => setMethod(e.target.value as keyof typeof payments)}
        >
          {Object.entries(payments).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Prazos em dias (ex.: 28/56)
        <input
          className={control}
          name={`payment:${id}:due`}
          pattern="[0-9]+(/[0-9]+)*"
          required={method === "BOLETO_FATURADO"}
        />
      </label>
      <label>
        Parcelas
        <input
          className={control}
          name={`payment:${id}:installments`}
          type="number"
          min="1"
          max="24"
          defaultValue="1"
          required
        />
      </label>
      <label>
        Desconto (%)
        <input
          className={control}
          name={`payment:${id}:discount`}
          type="number"
          min="0"
          max="100"
          step="0.01"
        />
      </label>
      <label>
        Observações
        <input
          className={control}
          name={`payment:${id}:notes`}
          maxLength={240}
        />
      </label>
      <label className="self-center">
        <input name={`payment:${id}:credit`} type="checkbox" /> Requer análise
        de crédito
      </label>
      {canRemove && (
        <Button type="button" variant="outline" onClick={remove}>
          Remover condição
        </Button>
      )}
    </div>
  );
}

export function QuoteForm({
  invite,
  endpoint,
  magicToken,
}: {
  invite: Invite;
  endpoint: string;
  magicToken?: string;
}) {
  const [freightType, setFreightType] = useState<Freight>("CIF");
  const [terms, setTerms] = useState([0]);
  const [next, setNext] = useState(1);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const str = (key: string) =>
      String(data.get(key) ?? "").trim() || undefined;
    const int = (key: string) => (str(key) ? Number(str(key)) : undefined);
    const cents = (key: string) =>
      str(key) ? Math.round(Number(str(key)) * 100) : undefined;
    setPending(true);
    setError("");
    try {
      const quote = {
        items: invite.items.map(({ id }) => ({
          rfqItemId: id,
          availability: str(`${id}:state`),
          equivalentDescription: str(`${id}:equivalent`),
          equivalentBrand: str(`${id}:brand`),
          packUnit: str(`${id}:packUnit`),
          packQuantity: int(`${id}:factor`),
          unitPriceCents: cents(`${id}:price`),
          tiers: data.getAll(`${id}:tier`).map((tier) => ({
            minQuantity: int(`${id}:${tier}:min`),
            maxQuantity: int(`${id}:${tier}:max`) ?? null,
            unitPriceCents: cents(`${id}:${tier}:price`),
          })),
        })),
        freightType,
        freightCents: cents("freight"),
        freeFreightAboveCents: cents("free"),
        minOrderCents: cents("minimum"),
        deliveryDays: int("days"),
        validUntil: str("valid"),
        notes: str("notes"),
        paymentTerms: data.getAll("payment").map((id) => ({
          method: str(`payment:${id}:method`),
          dueDays: str(`payment:${id}:due`)?.split("/").map(Number),
          installments: int(`payment:${id}:installments`),
          discountBps: cents(`payment:${id}:discount`),
          requiresCreditAnalysis: data.has(`payment:${id}:credit`),
          notes: str(`payment:${id}:notes`),
        })),
      };
      await requestJson(
        endpoint,
        "POST",
        magicToken ? { token: magicToken, quote } : quote,
      );
      setSent(true);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <header className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">
          Cotação de {invite.buyerName}
        </p>
        <h1 className="text-3xl font-bold">
          {invite.title || "Responder cotação"}
        </h1>
        <p className="text-sm">
          Entrega no CEP {invite.deliveryCep}
          {invite.deadlineAt &&
            ` · Responda até ${dateTime(invite.deadlineAt)}`}
        </p>
        {invite.notes && <p className="whitespace-pre-wrap">{invite.notes}</p>}
      </header>
      {sent || !invite.canReply ? (
        <p role="status" className={panel}>
          {sent || invite.status === "RESPONDED"
            ? "Proposta enviada. Apenas o comprador pode visualizar sua proposta."
            : "Esta cotação não está mais aberta para resposta."}
        </p>
      ) : (
        <form method="post" onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Seus preços e condições são visíveis apenas para o comprador. As
            faixas são calculadas sobre a quantidade de embalagens.
          </p>
          <fieldset disabled={pending} className="space-y-4">
            {invite.items.map((item) => (
              <ItemFields key={item.id} item={item} />
            ))}
            <fieldset className={`${panel} space-y-4`}>
              <h2 className="text-xl font-semibold">Frete e entrega</h2>
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                <label>
                  Tipo de frete
                  <select
                    className={control}
                    value={freightType}
                    onChange={(e) => setFreightType(e.target.value as Freight)}
                  >
                    {Object.entries(freight).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {freightType !== "FOB" && (
                  <>
                    <CentInput
                      name="freight"
                      label="Valor do frete (R$)"
                      required={freightType === "FIXED"}
                    />
                    <CentInput
                      name="free"
                      label="Frete grátis a partir de (R$, opcional)"
                    />
                  </>
                )}
                <CentInput name="minimum" label="Pedido mínimo (R$)" />
                <label>
                  Prazo de entrega (dias)
                  <input
                    className={control}
                    name="days"
                    type="number"
                    min="0"
                    max="3650"
                    required
                  />
                </label>
                <label>
                  Validade da proposta
                  <input
                    className={control}
                    name="valid"
                    type="date"
                    required
                  />
                </label>
              </div>
              <label>
                Observações
                <textarea className={control} name="notes" maxLength={2000} />
              </label>
            </fieldset>
            <fieldset className={`${panel} space-y-3`}>
              <h2 className="text-xl font-semibold">
                Condições de pagamento B2B
              </h2>
              {terms.map((id) => (
                <PaymentFields
                  key={id}
                  id={id}
                  canRemove={terms.length > 1}
                  remove={() => setTerms(terms.filter((n) => n !== id))}
                />
              ))}
              <Button
                type="button"
                variant="outline"
                disabled={terms.length >= 12}
                onClick={() => {
                  setTerms([...terms, next]);
                  setNext(next + 1);
                }}
              >
                Adicionar condição
              </Button>
            </fieldset>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={!ready || pending}>
              {pending ? "Enviando…" : "Enviar proposta"}
            </Button>
          </fieldset>
        </form>
      )}
    </>
  );
}
