import { SaxesParser } from "saxes";
import { z } from "zod";
import type { FiscalFields } from "@/db/schema/order-fiscal";
import { AuthError } from "@/modules/auth-orgs/errors";

export const MAX_NFE_BYTES = 1024 * 1024;
const namespace = "http://www.portalfiscal.inf.br/nfe";
const decimal = (whole: number, scale: number) =>
  z.string().regex(new RegExp(`^\\d{1,${whole}}(?:\\.\\d{1,${scale}})?$`));
const reference = z.string().trim().min(1).max(64);
const accessKey = z
  .string()
  .transform((value) => value.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^\d{44}$/));
const money = decimal(13, 2);
const fields = z.object({
  reference,
  total: money,
  items: z
    .array(
      z.object({
        line: z.string().regex(/^[1-9][0-9]{0,2}$/),
        description: z.string().trim().min(1).max(120),
        unit: z.string().trim().min(1).max(32),
        quantity: decimal(11, 4).refine((value) => Number(value) > 0),
        unitPrice: decimal(13, 10),
        total: money,
      }),
    )
    .min(1)
    .max(990)
    .refine(
      (items) => new Set(items.map((item) => item.line)).size === items.length,
    ),
});

export const attachedFiscalInput = z.discriminatedUnion("documentType", [
  z.object({
    documentType: z.literal("NFE"),
    attachmentId: z.uuid(),
    fields: fields.extend({ reference: accessKey }),
  }),
  z.object({
    documentType: z.literal("OTHER"),
    attachmentId: z.uuid(),
    fields,
  }),
]);

function invalid(): never {
  throw new AuthError(422, "XML de NF-e inválido ou não suportado.");
}

export function parseNfe(bytes: Uint8Array): FiscalFields {
  if (bytes.length > MAX_NFE_BYTES) {
    throw new AuthError(413, "Arquivo muito grande.");
  }
  const parser = new SaxesParser({ xmlns: true });
  const path: string[] = [];
  const items: Record<string, string>[] = [];
  const invoice: Record<string, string> = {};
  const productFields: Record<string, string> = {
    xProd: "description",
    uCom: "unit",
    qCom: "quantity",
    vUnCom: "unitPrice",
    vProd: "total",
  };
  let currentItem: Record<string, string> | undefined;
  let invoicePath: string | undefined;
  let active:
    | {
        depth: number;
        target: Record<string, string>;
        key: string;
        text: string;
      }
    | undefined;

  function capture(target: Record<string, string>, key: string) {
    if (Object.hasOwn(target, key)) invalid();
    active = { depth: path.length, target, key, text: "" };
  }

  parser.on("error", invalid);
  parser.on("doctype", invalid);
  parser.on("processinginstruction", invalid);
  parser.on("xmldecl", ({ encoding, version }) => {
    if (version !== "1.0" || (encoding && encoding.toLowerCase() !== "utf-8"))
      invalid();
  });
  parser.on("opentag", (tag) => {
    if (active || path.length >= 32) invalid();
    path.push(tag.uri === namespace ? tag.local : "");
    const at = path.join("/");
    if (path.length === 1 && at !== "NFe" && at !== "nfeProc") invalid();
    if (at === "NFe/infNFe" || at === "nfeProc/NFe/infNFe") {
      const id = tag.attributes.Id;
      if (invoicePath || !id || !/^NFe\d{44}$/.test(id.value)) invalid();
      invoicePath = at;
      invoice.reference = id.value.slice(3);
    }
    if (!invoicePath) return;
    if (at === `${invoicePath}/det`) {
      if (items.length >= 990 || !tag.attributes.nItem) invalid();
      currentItem = { line: tag.attributes.nItem.value };
      items.push(currentItem);
    }
    if (at === `${invoicePath}/total/ICMSTot/vNF`) capture(invoice, "total");
    const key = Object.hasOwn(productFields, tag.local)
      ? productFields[tag.local]
      : undefined;
    if (key && currentItem && at === `${invoicePath}/det/prod/${tag.local}`)
      capture(currentItem, key);
  });
  function append(value: string) {
    if (!active) return;
    active.text += value;
    if (active.text.length > 256) invalid();
  }
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (active?.depth === path.length) {
      active.target[active.key] = active.text.trim();
      active = undefined;
    }
    if (path.join("/") === `${invoicePath}/det`) currentItem = undefined;
    path.pop();
  });
  try {
    parser
      .write(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      .close();
  } catch {
    invalid();
  }
  const parsed = fields.safeParse({ ...invoice, items });
  if (!parsed.success) invalid();
  return parsed.data;
}
