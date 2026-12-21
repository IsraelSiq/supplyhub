import { describe, expect, it } from "vitest";
import {
  buildXlsxBuffer,
  hasSuspiciousSpreadsheetFormula,
  isLikelyXlsxSignature,
  parseXlsxWorkbook,
  XLSX_MAX_BYTES,
  XLSX_TEMPLATE_SHEETS,
  XlsxError,
} from "./xlsx";

function buildRawZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe("XLSX parser & security", () => {
  it("parses multi-sheet workbooks and selects requested sheet", () => {
    const buf = buildXlsxBuffer([
      {
        name: "Instrucoes",
        rows: [
          ["campo", "descricao"],
          ["sku", "Codigo interno"],
        ],
      },
      {
        name: "Catalogo",
        rows: [
          ["sku", "product_name", "reference_price"],
          ["SKU-100", "Parafuso Sextavado", 52.9],
          ["SKU-200", "Porca M8", 12.5],
        ],
      },
    ]);

    expect(isLikelyXlsxSignature(buf)).toBe(true);
    const parsed = parseXlsxWorkbook(buf, { sheetName: "Catalogo" });
    expect(parsed.sheetNames).toEqual(["Instrucoes", "Catalogo"]);
    expect(parsed.selectedSheet).toBe("Catalogo");
    expect(parsed.headers).toEqual(["sku", "product_name", "reference_price"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      cells: ["SKU-100", "Parafuso Sextavado", "52.9"],
      formulaColumns: [],
      cellErrors: [],
    });
  });

  it("builds a valid downloadable XLSX template", () => {
    const buf = buildXlsxBuffer(XLSX_TEMPLATE_SHEETS);
    const parsed = parseXlsxWorkbook(buf);
    expect(parsed.selectedSheet).toBe("Catalogo");
    expect(parsed.headers).toContain("sku");
    expect(parsed.headers).toContain("product_name");
    expect(parsed.rows.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects empty sheets and header-only sheets", () => {
    const emptyBuf = buildXlsxBuffer([{ name: "Vazia", rows: [] }]);
    expect(() => parseXlsxWorkbook(emptyBuf)).toThrow(XlsxError);

    const headerOnly = buildXlsxBuffer([
      { name: "Cabecalho", rows: [["sku", "product_name"]] },
    ]);
    expect(() => parseXlsxWorkbook(headerOnly)).toThrow(/linhas de dados/i);
  });

  it("rejects malformed/non-ZIP payloads and files above the server byte ceiling", () => {
    expect(() =>
      parseXlsxWorkbook(Buffer.from("not-a-zip-file", "utf8")),
    ).toThrow(XlsxError);

    const oversized = new Uint8Array(XLSX_MAX_BYTES + 1);
    expect(() => parseXlsxWorkbook(oversized)).toThrow(
      /limite máximo de 5 MB/i,
    );
  });

  it("rejects macro-enabled workbooks and XXE declarations", () => {
    const macroZip = buildRawZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "xl/workbook.xml", data: Buffer.from("<workbook/>") },
      { name: "xl/vbaProject.bin", data: Buffer.from("macro") },
    ]);
    expect(() => parseXlsxWorkbook(macroZip)).toThrow(/macros/i);

    const xxeZip = buildRawZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      {
        name: "xl/workbook.xml",
        data: Buffer.from(
          '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><workbook/>',
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: Buffer.from("<Relationships/>"),
      },
    ]);
    expect(() => parseXlsxWorkbook(xxeZip)).toThrow(
      /declarações XML não permitidas/i,
    );
  });

  it("enforces server-side row ceiling", () => {
    const buf = buildXlsxBuffer([
      {
        name: "Lote",
        rows: [
          ["sku", "product_name"],
          ["S1", "P1"],
          ["S2", "P2"],
          ["S3", "P3"],
        ],
      },
    ]);
    expect(() => parseXlsxWorkbook(buf, { maxRows: 2 })).toThrow(
      /limite máximo de 2 linhas/i,
    );
  });

  it("flags XML formula cells and formula-injection strings", () => {
    expect(hasSuspiciousSpreadsheetFormula("=CMD|' /C calc'!A0")).toBe(true);
    expect(hasSuspiciousSpreadsheetFormula("+SUM(A1:A2)")).toBe(true);
    expect(hasSuspiciousSpreadsheetFormula("-12.50")).toBe(false);
    expect(hasSuspiciousSpreadsheetFormula("Produto normal")).toBe(false);

    const formulaZip = buildRawZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      {
        name: "xl/workbook.xml",
        data: Buffer.from(
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: Buffer.from(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from(
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>sku</t></is></c><c r="B1" t="inlineStr"><is><t>reference_price</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>=HYPERLINK("http://evil")</t></is></c><c r="B2"><f>SUM(C1:C2)</f><v>10</v></c></row></sheetData></worksheet>',
        ),
      },
    ]);

    const parsed = parseXlsxWorkbook(formulaZip);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].cellErrors.length).toBeGreaterThanOrEqual(2);
  });

  it("preserves column alignment across self-closing empty formatted cells", () => {
    const emptyCellZip = buildRawZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      {
        name: "xl/workbook.xml",
        data: Buffer.from(
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Planilha1" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: Buffer.from(
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from(
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>sku</t></is></c><c r="B1" t="inlineStr"><is><t>brand</t></is></c><c r="C1" t="inlineStr"><is><t>reference_price</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>SKU-9</t></is></c><c r="B2" s="1"/><c r="C2"><v>49.90</v></c></row></sheetData></worksheet>',
        ),
      },
    ]);

    const parsed = parseXlsxWorkbook(emptyCellZip);
    expect(parsed.rows[0].cells).toEqual(["SKU-9", "", "49.90"]);
  });
});
