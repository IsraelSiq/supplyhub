import { deflateRawSync, inflateRawSync } from "node:zlib";

export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" as const;
export const CSV_MIME = "text/csv" as const;

export const XLSX_MAX_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_BYTES = 5 * 1024 * 1024;
export const XLSX_MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
export const XLSX_MAX_ENTRIES = 200;
export const XLSX_MAX_COMPRESSION_RATIO = 100;
export const XLSX_MAX_SHEETS = 20;
export const XLSX_MAX_ROWS = 5_000;
export const XLSX_MAX_COLUMNS = 100;
export const XLSX_MAX_CELL_LENGTH = 4_000;

export class XlsxError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: 400 | 413 | 415 | 422 = 422,
    public readonly sheetSelection?: {
      sheetNames: string[];
      selectedSheet: string;
    },
  ) {
    super(message);
    this.name = "XlsxError";
  }
}

export type XlsxParsedRow = {
  rowNumber: number;
  cells: string[];
  formulaColumns: number[];
  cellErrors: string[];
};

export type XlsxWorkbookResult = {
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  rows: XlsxParsedRow[];
};

type ZipEntryInfo = {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function normalizeZipPath(rawPath: string): string {
  const replaced = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = replaced.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      throw new XlsxError(
        "INVALID_XLSX_PATH",
        "Arquivo XLSX contém caminho inválido.",
        422,
      );
    }
    resolved.push(part);
  }
  return resolved.join("/");
}

function parseZipCentralDirectory(buf: Buffer): Map<string, ZipEntryInfo> {
  if (buf.length < 22) {
    throw new XlsxError("MALFORMED_XLSX", "Arquivo XLSX inválido.", 415);
  }
  if (
    buf[0] !== 0x50 ||
    buf[1] !== 0x4b ||
    buf[2] !== 0x03 ||
    buf[3] !== 0x04
  ) {
    throw new XlsxError(
      "INVALID_XLSX_SIGNATURE",
      "Assinatura binária inválida para arquivo XLSX.",
      415,
    );
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const maxCommentLen = Math.min(buf.length - 22, 65535);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= buf.length - 22 - maxCommentLen; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new XlsxError(
      "MALFORMED_XLSX",
      "Arquivo XLSX corrompido (cabeçalho ZIP ausente).",
      422,
    );
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > XLSX_MAX_ENTRIES) {
    throw new XlsxError(
      "XLSX_ENTRY_LIMIT",
      "Arquivo XLSX excede o limite de entradas permitidas.",
      422,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new XlsxError(
      "MALFORMED_XLSX",
      "Arquivo XLSX corrompido (diretório central inválido).",
      422,
    );
  }

  const entries = new Map<string, ZipEntryInfo>();
  let pos = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > cdOffset + cdSize || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new XlsxError(
        "MALFORMED_XLSX",
        "Arquivo XLSX corrompido (entrada ZIP inválida).",
        422,
      );
    }
    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const nameEnd = pos + 46 + nameLen;
    if (nameEnd > cdOffset + cdSize) {
      throw new XlsxError("MALFORMED_XLSX", "Arquivo XLSX corrompido.", 422);
    }
    const rawName = buf.subarray(pos + 46, nameEnd).toString("utf8");
    const name = normalizeZipPath(rawName);
    pos = nameEnd + extraLen + commentLen;

    if (
      name.toLowerCase().endsWith("vbaproject.bin") ||
      name.toLowerCase().includes("macrosheets")
    ) {
      throw new XlsxError(
        "XLSX_MACROS_NOT_ALLOWED",
        "Planilhas com macros não são permitidas.",
        415,
      );
    }
    if (
      name === "EncryptionInfo" ||
      name === "EncryptedPackage" ||
      name.toLowerCase().includes("encrypted")
    ) {
      throw new XlsxError(
        "XLSX_ENCRYPTED_NOT_ALLOWED",
        "Planilhas protegidas por senha não são suportadas.",
        422,
      );
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > XLSX_MAX_UNCOMPRESSED_BYTES) {
      throw new XlsxError(
        "XLSX_DECOMPRESSED_TOO_LARGE",
        "Conteúdo descompactado da planilha excede o limite permitido.",
        413,
      );
    }
    if (
      compressedSize > 0 &&
      uncompressedSize / compressedSize > XLSX_MAX_COMPRESSION_RATIO &&
      uncompressedSize > 64 * 1024
    ) {
      throw new XlsxError(
        "XLSX_COMPRESSION_RATIO",
        "Taxa de compressão suspeita no arquivo XLSX.",
        422,
      );
    }

    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  return entries;
}

function readZipEntryText(
  buf: Buffer,
  entries: Map<string, ZipEntryInfo>,
  name: string,
  budget: { remaining: number },
): string | null {
  const entry = entries.get(name);
  if (!entry) return null;

  const offset = entry.localHeaderOffset;
  if (offset + 30 > buf.length || buf.readUInt32LE(offset) !== 0x04034b50) {
    throw new XlsxError("MALFORMED_XLSX", "Arquivo XLSX corrompido.", 422);
  }
  const localNameLen = buf.readUInt16LE(offset + 26);
  const localExtraLen = buf.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new XlsxError("MALFORMED_XLSX", "Arquivo XLSX truncado.", 422);
  }

  const compressed = buf.subarray(dataStart, dataEnd);
  let raw: Buffer;
  if (entry.compressionMethod === 0) {
    if (compressed.length > budget.remaining) {
      throw new XlsxError(
        "XLSX_ZIP_BOMB",
        "Conteúdo descompactado da planilha excede o limite de segurança.",
        422,
      );
    }
    raw = compressed;
  } else if (entry.compressionMethod === 8) {
    try {
      raw = inflateRawSync(compressed, {
        maxOutputLength: Math.max(0, budget.remaining),
      });
    } catch {
      throw new XlsxError(
        "XLSX_ZIP_BOMB",
        "Não foi possível descompactar a planilha XLSX dentro do limite de segurança.",
        422,
      );
    }
  } else {
    throw new XlsxError(
      "UNSUPPORTED_XLSX_COMPRESSION",
      "Método de compressão ZIP não suportado no arquivo XLSX.",
      415,
    );
  }

  if (
    raw.length > budget.remaining ||
    (entry.uncompressedSize > 0 && raw.length !== entry.uncompressedSize)
  ) {
    throw new XlsxError(
      "XLSX_ZIP_BOMB",
      "Tamanho real da entrada XLSX diverge ou excede o limite de segurança.",
      422,
    );
  }
  if (
    raw.length > 4096 &&
    compressed.length > 0 &&
    raw.length / compressed.length > XLSX_MAX_COMPRESSION_RATIO
  ) {
    throw new XlsxError(
      "XLSX_ZIP_BOMB",
      "Taxa de compressão real do arquivo XLSX excede o limite de segurança.",
      422,
    );
  }
  budget.remaining -= raw.length;

  const text = raw.toString("utf8");
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(text)) {
    throw new XlsxError(
      "UNSAFE_XLSX_XML",
      "Arquivo XLSX contém declarações XML não permitidas.",
      422,
    );
  }
  return text;
}

export function isLikelyXlsxSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 22 || bytes.byteLength > XLSX_MAX_BYTES) {
    return false;
  }
  try {
    const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = parseZipCentralDirectory(buf);
    if (
      !entries.has("[Content_Types].xml") ||
      !entries.has("xl/workbook.xml")
    ) {
      return false;
    }
    for (const key of entries.keys()) {
      if (key.startsWith("xl/worksheets/") && key.endsWith(".xml")) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint = entity.startsWith("#x")
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
          if (
            !Number.isFinite(codePoint) ||
            codePoint < 0 ||
            codePoint > 0x10ffff
          ) {
            return match;
          }
          return String.fromCodePoint(codePoint);
        }
      }
    },
  );
}

function encodeXmlEntities(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i) - 64;
    if (code < 1 || code > 26) return -1;
    index = index * 26 + code;
  }
  return index - 1;
}

function indexToColumnLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const result: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    let combined = "";
    while ((tMatch = tRe.exec(inner)) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    result.push(combined);
  }
  return result;
}

function parseWorkbookSheets(
  workbookXml: string,
  relsXml: string | null,
): Array<{ name: string; target: string }> {
  const relTargets = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRe.exec(relsXml)) !== null) {
      const attrs = parseAttributes(relMatch[1]);
      if (attrs.Id && attrs.Target) {
        const target = attrs.Target.startsWith("/")
          ? normalizeZipPath(attrs.Target)
          : normalizeZipPath(`xl/${attrs.Target}`);
        relTargets.set(attrs.Id, target);
      }
    }
  }

  const sheets: Array<{ name: string; target: string }> = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseAttributes(match[1]);
    const name = attrs.name;
    const relId = attrs["r:id"] ?? attrs.id;
    if (!name) continue;
    const target =
      (relId ? relTargets.get(relId) : undefined) ??
      `xl/worksheets/sheet${sheets.length + 1}.xml`;
    sheets.push({ name, target });
    if (sheets.length > XLSX_MAX_SHEETS) {
      throw new XlsxError(
        "XLSX_SHEET_LIMIT",
        `A planilha excede o limite máximo de ${XLSX_MAX_SHEETS} abas.`,
        422,
      );
    }
  }

  if (sheets.length === 0) {
    throw new XlsxError(
      "EMPTY_WORKBOOK",
      "A planilha XLSX não possui nenhuma aba válida.",
      422,
    );
  }
  return sheets;
}

const FORMULA_INJECTION_TEXT = /^(?:=|@|\t|\r|[+-](?!\d+(?:[.,]\d+)?$))/;

export function hasSuspiciousSpreadsheetFormula(text: string): boolean {
  return FORMULA_INJECTION_TEXT.test(text);
}

function parseWorksheetXml(
  xml: string,
  sharedStrings: string[],
  maxRows: number,
  maxColumns: number,
): Array<{
  rowNumber: number;
  cells: string[];
  formulaColumns: number[];
  cellErrors: string[];
}> {
  const rows: Array<{
    rowNumber: number;
    cells: string[];
    formulaColumns: number[];
    cellErrors: string[];
  }> = [];

  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let fallbackRowNum = 0;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    fallbackRowNum++;
    const rowAttrs = parseAttributes(rowMatch[1]);
    const rowNumber = rowAttrs.r
      ? Number.parseInt(rowAttrs.r, 10) || fallbackRowNum
      : fallbackRowNum;
    const rowBody = rowMatch[2];

    const cells: string[] = [];
    const formulaColumns: number[] = [];
    const cellErrors: string[] = [];

    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let nextCol = 0;

    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = parseAttributes(cellMatch[1]);
      const body = cellMatch[2] ?? "";

      let colIdx = nextCol;
      if (attrs.r) {
        const lettersMatch = /^([A-Z]+)\d+$/i.exec(attrs.r);
        if (lettersMatch) {
          const parsedCol = columnLettersToIndex(lettersMatch[1].toUpperCase());
          if (parsedCol >= 0) colIdx = parsedCol;
        }
      }
      if (colIdx >= maxColumns) {
        throw new XlsxError(
          "XLSX_COLUMN_LIMIT",
          `A planilha excede o limite máximo de ${maxColumns} colunas.`,
          422,
        );
      }
      nextCol = colIdx + 1;

      while (cells.length <= colIdx) {
        cells.push("");
      }

      const cellType = attrs.t ?? "";
      const hasFormulaTag =
        /<f\b[^>]*>/.test(body) || /<f\b[^>]*\/>/.test(body);
      let value = "";

      if (cellType === "s") {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const idx = vMatch ? Number.parseInt(vMatch[1].trim(), 10) : -1;
        value =
          Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
            ? sharedStrings[idx]
            : "";
      } else if (cellType === "inlineStr") {
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(body)) !== null) {
          value += decodeXmlEntities(tMatch[1]);
        }
      } else if (cellType === "b") {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        value = vMatch?.[1].trim() === "1" ? "true" : "false";
      } else if (cellType === "e") {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const errCode = vMatch ? decodeXmlEntities(vMatch[1].trim()) : "#ERROR";
        value = errCode;
        cellErrors.push(
          `Coluna ${indexToColumnLetters(colIdx)} contém erro de planilha (${errCode}).`,
        );
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        value = vMatch ? decodeXmlEntities(vMatch[1]) : "";
      }

      if (value.length > XLSX_MAX_CELL_LENGTH) {
        throw new XlsxError(
          "XLSX_CELL_TOO_LONG",
          `Célula na linha ${rowNumber}, coluna ${indexToColumnLetters(colIdx)} excede o tamanho máximo permitido.`,
          422,
        );
      }

      if (
        hasFormulaTag ||
        (cellType !== "b" &&
          cellType !== "e" &&
          value.length > 0 &&
          hasSuspiciousSpreadsheetFormula(value))
      ) {
        formulaColumns.push(colIdx);
        cellErrors.push(
          `Coluna ${indexToColumnLetters(colIdx)} contém fórmula não permitida.`,
        );
      }

      cells[colIdx] = value;
    }

    const hasAnyValue = cells.some((c) => c.trim().length > 0);
    if (!hasAnyValue) continue;

    rows.push({ rowNumber, cells, formulaColumns, cellErrors });
    if (rows.length > maxRows + 1) {
      throw new XlsxError(
        "XLSX_ROW_LIMIT",
        `A planilha excede o limite máximo de ${maxRows} linhas de dados.`,
        422,
      );
    }
  }

  return rows;
}

export function parseXlsxWorkbook(
  bytes: Uint8Array,
  options: {
    sheetName?: string | null;
    maxRows?: number;
    maxColumns?: number;
  } = {},
): XlsxWorkbookResult {
  if (bytes.byteLength === 0) {
    throw new XlsxError("EMPTY_FILE", "Arquivo XLSX está vazio.", 422);
  }
  if (bytes.byteLength > XLSX_MAX_BYTES) {
    throw new XlsxError(
      "XLSX_TOO_LARGE",
      `Arquivo XLSX excede o limite máximo de ${Math.round(XLSX_MAX_BYTES / (1024 * 1024))} MB.`,
      413,
    );
  }

  const maxRows = options.maxRows ?? XLSX_MAX_ROWS;
  const maxColumns = options.maxColumns ?? XLSX_MAX_COLUMNS;
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = parseZipCentralDirectory(buf);

  if (!entries.has("[Content_Types].xml")) {
    throw new XlsxError(
      "MALFORMED_XLSX",
      "Arquivo não é uma planilha XLSX válida ([Content_Types].xml ausente).",
      415,
    );
  }

  const budget = { remaining: XLSX_MAX_UNCOMPRESSED_BYTES };

  const workbookXml = readZipEntryText(buf, entries, "xl/workbook.xml", budget);
  if (!workbookXml) {
    throw new XlsxError(
      "MALFORMED_XLSX",
      "Arquivo XLSX inválido (xl/workbook.xml ausente).",
      415,
    );
  }

  const relsXml = readZipEntryText(
    buf,
    entries,
    "xl/_rels/workbook.xml.rels",
    budget,
  );
  const sheets = parseWorkbookSheets(workbookXml, relsXml);
  const sheetNames = sheets.map((s) => s.name);

  const requestedSheet = options.sheetName?.trim() || null;
  const selected = requestedSheet
    ? sheets.find((s) => s.name === requestedSheet)
    : sheets[0];
  if (!selected) {
    throw new XlsxError(
      "SHEET_NOT_FOUND",
      `Aba "${requestedSheet}" não encontrada. Abas disponíveis: ${sheetNames.join(", ")}.`,
      422,
    );
  }

  const sheetXml = readZipEntryText(buf, entries, selected.target, budget);
  if (!sheetXml) {
    throw new XlsxError(
      "MALFORMED_XLSX",
      `Conteúdo da aba "${selected.name}" não encontrado no arquivo XLSX.`,
      422,
    );
  }

  const sharedStringsXml = readZipEntryText(
    buf,
    entries,
    "xl/sharedStrings.xml",
    budget,
  );
  const sharedStrings = parseSharedStrings(sharedStringsXml);

  const parsedRows = parseWorksheetXml(
    sheetXml,
    sharedStrings,
    maxRows,
    maxColumns,
  );
  if (parsedRows.length < 2) {
    throw new XlsxError(
      "EMPTY_SHEET",
      "A aba selecionada está vazia ou não possui linhas de dados após o cabeçalho.",
      422,
      { sheetNames, selectedSheet: selected.name },
    );
  }

  const headerRow = parsedRows[0];
  if (headerRow.formulaColumns.length > 0) {
    throw new XlsxError(
      "FORMULA_IN_HEADER",
      "O cabeçalho da planilha não pode conter fórmulas.",
      422,
    );
  }

  const headers = headerRow.cells.map((h) => h.trim());
  const dataRows = parsedRows.slice(1);

  return {
    sheetNames,
    selectedSheet: selected.name,
    headers,
    rows: dataRows,
  };
}

export type XlsxBuildSheet = {
  name: string;
  rows: Array<Array<string | number | boolean | null | undefined>>;
  rawCellOverrides?: Record<string, string>;
};

function createZipArchive(
  files: Array<{ name: string; content: Buffer }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const uncompressed = file.content;
    const compressed = deflateRawSync(uncompressed);
    const checksum = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function buildXlsxBuffer(sheets: XlsxBuildSheet[]): Buffer {
  if (sheets.length === 0) {
    throw new Error("At least one sheet is required.");
  }

  const files: Array<{ name: string; content: Buffer }> = [];

  const contentTypeOverrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");
  files.push({
    name: "[Content_Types].xml",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `${contentTypeOverrides}</Types>`,
      "utf8",
    ),
  });

  files.push({
    name: "_rels/.rels",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
      "utf8",
    ),
  });

  const sheetTags = sheets
    .map(
      (s, i) =>
        `<sheet name="${encodeXmlEntities(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  files.push({
    name: "xl/workbook.xml",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${sheetTags}</sheets></workbook>`,
      "utf8",
    ),
  });

  const wbRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`,
      "utf8",
    ),
  });

  sheets.forEach((sheet, idx) => {
    const rowXml = sheet.rows
      .map((row, rIdx) => {
        const rowNum = rIdx + 1;
        const cellsXml = row
          .map((val, cIdx) => {
            const ref = `${indexToColumnLetters(cIdx)}${rowNum}`;
            if (sheet.rawCellOverrides && ref in sheet.rawCellOverrides) {
              return sheet.rawCellOverrides[ref];
            }
            if (val === null || val === undefined || val === "") return "";
            if (typeof val === "number" && Number.isFinite(val)) {
              return `<c r="${ref}"><v>${val}</v></c>`;
            }
            if (typeof val === "boolean") {
              return `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${encodeXmlEntities(String(val))}</t></is></c>`;
          })
          .join("");
        return `<row r="${rowNum}">${cellsXml}</row>`;
      })
      .join("");

    files.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
          `<sheetData>${rowXml}</sheetData></worksheet>`,
        "utf8",
      ),
    });
  });

  return createZipArchive(files);
}

export const XLSX_TEMPLATE_SHEETS: XlsxBuildSheet[] = [
  {
    name: "Catalogo",
    rows: [
      [
        "sku",
        "product_name",
        "brand",
        "category_slug",
        "gtin_ean",
        "ncm",
        "base_unit",
        "pack_unit",
        "pack_quantity",
        "price_mode",
        "reference_price",
        "min_order_quantity",
        "tiers",
        "restricted",
      ],
      [
        "VS-LUVA-G",
        "Luva de procedimento nitrílica G",
        "SafeHand",
        "uso-clinico",
        "7891234567001",
        "40151900",
        "UN",
        "CX",
        100,
        "PUBLIC_PRICE",
        52.9,
        1,
        "1-9:52.90|10-49:48.90|50+:45.00",
        false,
      ],
      [
        "VS-SER-10",
        "Seringa descartável 10 ml",
        "MedPlus",
        "uso-clinico",
        "",
        "90183119",
        "UN",
        "CX",
        100,
        "ON_QUOTE",
        "",
        2,
        "",
        false,
      ],
    ],
  },
];
