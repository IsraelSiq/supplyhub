import { describe, expect, it } from "vitest";
import { compareFiscalSources } from "./fiscal-comparison";
import { MAX_NFE_BYTES, parseNfe } from "./nfe";

const key = "1".repeat(44);
const nfe = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${key}">
  <det nItem="1"><prod><xProd>Luva &amp; proteção</xProd><uCom>CX</uCom>
  <qCom>6.2500</qCom><vUnCom>12.3456789012</vUnCom><vProd>77.16</vProd></prod></det>
  <total><ICMSTot><vNF>77.16</vNF></ICMSTot></total>
</infNFe></NFe>`;
const parse = (xml: string) => parseNfe(new TextEncoder().encode(xml));

describe("documentary NF-e import", () => {
  it("reads namespace-qualified fiscal fields without rounding XML prices", () => {
    expect(
      parse(`<?xml version="1.0" encoding="UTF-8"?>
      <nfeProc xmlns="http://www.portalfiscal.inf.br/nfe">${nfe}</nfeProc>`),
    ).toEqual({
      reference: key,
      total: "77.16",
      items: [
        {
          line: "1",
          description: "Luva & proteção",
          unit: "CX",
          quantity: "6.2500",
          unitPrice: "12.3456789012",
          total: "77.16",
        },
      ],
    });
  });

  it.each([
    "<NFe>",
    `<!DOCTYPE NFe>${nfe}`,
    `<?document instruction?>${nfe}`,
    nfe.replace("http://www.portalfiscal.inf.br/nfe", "urn:other"),
    nfe.replace("<vNF>77.16</vNF>", "<vNF>77.16</vNF><vNF>0.01</vNF>"),
    nfe.replace("6.2500", "6e-1"),
    nfe.replace("Luva &amp; proteção", "&undefined;"),
    nfe.replace("<det", "<extra>".repeat(32) + "<det"),
  ])("rejects malformed or unsupported XML %#", (xml) => {
    expect(() => parse(xml)).toThrow("XML de NF-e inválido");
  });

  it("rejects invalid UTF-8 and oversized input", () => {
    expect(() => parseNfe(new Uint8Array([255]))).toThrow(
      "XML de NF-e inválido",
    );
    expect(() => parseNfe(new Uint8Array(MAX_NFE_BYTES + 1))).toThrow(
      "Arquivo muito grande",
    );
  });

  it("keeps receipt-only prices unavailable and reports unmatched fiscal lines", () => {
    const document = parse(nfe);
    const item = {
      id: "item",
      descriptionSnapshot: "Luva & proteção",
      packUnit: "CX",
      quantity: "10.000",
      unitPriceCents: 1234,
      totalCents: 12340,
    };
    const receipt = {
      receiptId: "receipt",
      purchaseOrderItemId: item.id,
      acceptedQuantity: "6.250",
    };
    const rows = compareFiscalSources(
      { totalCents: 12340 },
      [item],
      [receipt],
      [{ fields: document }],
    );
    expect(rows).toContainEqual({
      item: "Luva & proteção (CX)",
      field: "unitPrice",
      order: "12.34",
      receipt: null,
      fiscal: "12.3456789012",
      different: true,
    });
    expect(rows).toContainEqual({
      item: "Luva & proteção (CX)",
      field: "total",
      order: "123.4",
      receipt: "77.13",
      fiscal: "77.16",
      different: true,
    });
    expect(
      compareFiscalSources(
        { totalCents: 12340 },
        [item, { ...item, id: "ambiguous" }],
        [receipt],
        [{ fields: document }],
      )[0],
    ).toMatchObject({
      field: "unmatchedLine",
      different: true,
    });
  });
});
