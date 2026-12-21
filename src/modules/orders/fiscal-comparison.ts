import type {
  FiscalComparisonRow,
  FiscalFields,
} from "@/db/schema/order-fiscal";

type OrderItem = {
  id: string;
  descriptionSnapshot: string;
  packUnit: string;
  quantity: string;
  unitPriceCents: number;
  totalCents: number;
};

const precision = 10;
const factor = BigInt(10 ** precision);
const zero = BigInt(0);
const two = BigInt(2);
const centScale = BigInt(100);

function fixed(value: string): bigint {
  const [integer, decimals = ""] = value.split(".");
  return BigInt(integer) * factor + BigInt(decimals.padEnd(precision, "0"));
}

function format(value: bigint) {
  const whole = value / factor;
  const decimals = (value % factor).toString().padStart(precision, "0");
  return `${whole}.${decimals}`.replace(/\.?0+$/, "");
}

function cents(value: number) {
  return (BigInt(value) * factor) / centScale;
}

function lineKey(description: string, unit: string) {
  return JSON.stringify(
    [description, unit].map((value) =>
      value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase(),
    ),
  );
}

export function compareFiscalSources(
  order: { totalCents: number },
  items: OrderItem[],
  receipts: {
    receiptId: string;
    purchaseOrderItemId: string;
    acceptedQuantity: string;
  }[],
  documents: { fields: FiscalFields }[],
): FiscalComparisonRow[] {
  const rows: FiscalComparisonRow[] = [];
  const acceptedByItem = new Map<string, bigint>();
  const orderIdsByKey = new Map<string, string[]>();
  const fiscalByItem = new Map<string, FiscalFields["items"]>();
  for (const item of items) {
    const key = lineKey(item.descriptionSnapshot, item.packUnit);
    orderIdsByKey.set(key, [...(orderIdsByKey.get(key) ?? []), item.id]);
  }
  for (const receipt of receipts) {
    const id = receipt.purchaseOrderItemId;
    acceptedByItem.set(
      id,
      (acceptedByItem.get(id) ?? zero) + fixed(receipt.acceptedQuantity),
    );
  }
  let fiscalTotal = zero;
  for (const { fields } of documents) {
    fiscalTotal += fixed(fields.total);
    for (const item of fields.items) {
      const ids = orderIdsByKey.get(lineKey(item.description, item.unit));
      if (ids?.length !== 1) {
        rows.push({
          item: `${fields.reference} · linha ${item.line}`,
          field: "unmatchedLine",
          order: null,
          receipt: null,
          fiscal: `${item.description} (${item.quantity} ${item.unit}) · R$ ${item.unitPrice} / R$ ${item.total}`,
          different: true,
        });
      } else {
        const id = ids[0];
        const matched = fiscalByItem.get(id) ?? [];
        matched.push(item);
        fiscalByItem.set(id, matched);
      }
    }
  }

  let receiptSubtotal = zero;
  for (const item of items) {
    const name = `${item.descriptionSnapshot} (${item.packUnit})`;
    const ordered = fixed(item.quantity);
    const accepted = acceptedByItem.get(item.id) ?? zero;
    const unit = cents(item.unitPriceCents);
    const acceptedTotal =
      ((accepted * unit * centScale + (factor * factor) / two) /
        (factor * factor)) *
      (factor / centScale);
    receiptSubtotal += acceptedTotal;
    const lines = fiscalByItem.get(item.id);
    const quantity = lines?.reduce(
      (total, line) => total + fixed(line.quantity),
      zero,
    );
    const total = lines?.reduce((sum, line) => sum + fixed(line.total), zero);
    const fiscalPrices = lines
      ? [...new Set(lines.map((line) => format(fixed(line.unitPrice))))]
      : [];
    const orderedTotal = cents(item.totalCents);
    rows.push(
      {
        item: name,
        field: "quantity",
        order: format(ordered),
        receipt: format(accepted),
        fiscal: quantity === undefined ? null : format(quantity),
        different:
          ordered !== accepted ||
          (documents.length > 0 && (quantity ?? zero) !== accepted),
      },
      {
        item: name,
        field: "unitPrice",
        order: format(unit),
        receipt: null,
        fiscal: fiscalPrices.length ? fiscalPrices.join(" / ") : null,
        different: fiscalPrices.some((price) => price !== format(unit)),
      },
      {
        item: name,
        field: "total",
        order: format(orderedTotal),
        receipt: format(acceptedTotal),
        fiscal: total === undefined ? null : format(total),
        different:
          orderedTotal !== acceptedTotal ||
          (documents.length > 0 && (total ?? zero) !== acceptedTotal),
      },
    );
  }
  const orderTotal = cents(order.totalCents);
  rows.push({
    item: "Total do pedido / NF-e",
    field: "total",
    order: format(orderTotal),
    receipt: null,
    fiscal: documents.length ? format(fiscalTotal) : null,
    different: documents.length > 0 && fiscalTotal !== orderTotal,
  });
  rows.push({
    item: "Subtotal dos itens recebidos",
    field: "total",
    order: null,
    receipt: format(receiptSubtotal),
    fiscal: null,
    different: false,
  });
  return rows;
}
