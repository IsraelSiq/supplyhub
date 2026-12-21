import { createHash, randomUUID } from "node:crypto";
import { isLikelyXlsxSignature } from "@/modules/ingestion/xlsx";

export const defaultMaxBytes = 10 * 1024 * 1024;

const formats = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/json": "json",
  "application/xml": "xml",
  "text/csv": "csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
} as const;

export type StorageMime = keyof typeof formats;
export const defaultAllowedMimes: readonly StorageMime[] = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];
export type ScanStatus = "PENDING" | "CLEAN" | "REJECTED";
export type Entity = { type: string; id: string };
export type StorageOperation = "upload" | "download" | "delete";
export type Scanner = (
  bytes: Readonly<Uint8Array>,
  mime: StorageMime,
) => Promise<ScanStatus>;

type Scope = { organizationId: string; entity: Entity };
type Metadata = {
  id: string;
  mime: StorageMime;
  sizeBytes: number;
  sha256: string;
  retainUntil: Date;
  scanStatus: ScanStatus;
};
export type StoredObject = Metadata & Scope & { key: string };

export interface StorageDriver {
  put(key: string, bytes: Uint8Array, mime: StorageMime): Promise<void>;
  read(key: string): Promise<Uint8Array<ArrayBuffer>>;
  delete(key: string): Promise<void>;
}

export interface StorageMetadata {
  insert(object: StoredObject): Promise<void>;
  find(scope: Scope, id: string): Promise<StoredObject | undefined>;
  delete(scope: Scope, id: string): Promise<void>;
}

export class StorageError extends Error {
  constructor(
    public readonly status: 404 | 413 | 415 | 422,
    message: string,
  ) {
    super(message);
  }
}

function notFound() {
  return new StorageError(404, "Arquivo indisponível.");
}

function detectMime(
  bytes: Uint8Array,
  allowedMimes: readonly StorageMime[],
): StorageMime {
  const header = Buffer.from(bytes.subarray(0, 16));
  let detected: StorageMime | null = null;
  if (header.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    detected = "application/pdf";
  } else if (
    header.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  ) {
    detected = "image/png";
  } else if (header.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) {
    detected = "image/jpeg";
  } else if (
    header.subarray(0, 4).equals(Buffer.from("RIFF")) &&
    header.subarray(8, 12).equals(Buffer.from("WEBP")) &&
    ["VP8 ", "VP8L", "VP8X"].some((tag) =>
      header.subarray(12, 16).equals(Buffer.from(tag)),
    )
  ) {
    detected = "image/webp";
  } else if (
    allowedMimes.includes(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ) &&
    isLikelyXlsxSignature(bytes)
  ) {
    detected =
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  } else if (
    allowedMimes.includes("application/json") &&
    bytes.byteLength > 0
  ) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true })
        .decode(bytes)
        .trim();
      if (text.startsWith("{") || text.startsWith("[")) {
        JSON.parse(text);
        detected = "application/json";
      }
    } catch {
      detected = null;
    }
  } else if (allowedMimes.includes("application/xml")) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.trimStart().startsWith("<")) detected = "application/xml";
    } catch {
      detected = null;
    }
  } else if (allowedMimes.includes("text/csv") && bytes.byteLength > 0) {
    try {
      if (!bytes.includes(0)) {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (text.trim().length > 0) {
          detected = "text/csv";
        }
      }
    } catch {
      detected = null;
    }
  }
  if (!detected || !allowedMimes.includes(detected)) {
    throw new StorageError(415, "Formato de arquivo não permitido.");
  }
  return detected;
}

const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function assertObjectKey(key: string) {
  if (!uuidPattern.test(key)) throw new Error("Invalid storage object key.");
}

export function createStorageService({
  driver,
  metadata,
  authorize,
  scan = async () => "PENDING",
  allowedMimes = defaultAllowedMimes,
  maxBytes = defaultMaxBytes,
  now = Date.now,
}: {
  driver: StorageDriver;
  metadata: StorageMetadata;
  authorize: (
    entity: Entity,
    operation: StorageOperation,
  ) => Promise<string | null>;
  scan?: Scanner;
  allowedMimes?: readonly StorageMime[];
  maxBytes?: number;
  now?: () => number;
}) {
  async function requireScope(
    entity: Entity,
    operation: StorageOperation,
  ): Promise<Scope> {
    if (
      !uuidPattern.test(entity.id) ||
      !/^[a-z][a-z0-9_-]{0,59}$/.test(entity.type)
    ) {
      throw notFound();
    }
    const organizationId = await authorize(entity, operation);
    if (!organizationId) throw notFound();
    return { entity, organizationId };
  }

  async function resolveObject(
    entity: Entity,
    id: string,
    operation: "download" | "delete",
  ) {
    if (!uuidPattern.test(id)) throw notFound();
    const scope = await requireScope(entity, operation);
    const object = await metadata.find(scope, id);
    if (!object) throw notFound();
    return { scope, object };
  }

  return {
    async upload(
      entity: Entity,
      file: File,
      retainUntil: Date,
    ): Promise<Metadata> {
      const scope = await requireScope(entity, "upload");
      const expiresAt = new Date(retainUntil.getTime());
      if (
        !Number.isFinite(expiresAt.getTime()) ||
        expiresAt.getTime() <= now()
      ) {
        throw new StorageError(422, "Prazo de retenção inválido.");
      }
      if (file.size > maxBytes)
        throw new StorageError(413, "Arquivo muito grande.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const mime = detectMime(bytes, allowedMimes);
      const extension = file.name.split(".").at(-1)?.toLowerCase();
      if (
        !file.name.includes(".") ||
        (extension !== formats[mime] &&
          !(mime === "image/jpeg" && extension === "jpeg"))
      ) {
        throw new StorageError(
          415,
          "A extensão não corresponde ao formato do arquivo.",
        );
      }
      const scanStatus = await scan(bytes.slice(), mime);
      if (scanStatus === "REJECTED") {
        throw new StorageError(422, "Arquivo rejeitado pela inspeção.");
      }
      const details: Metadata = {
        id: randomUUID(),
        mime,
        sizeBytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        retainUntil: expiresAt,
        scanStatus,
      };
      const key = randomUUID();
      await driver.put(key, bytes, mime);
      try {
        await metadata.insert({ ...details, ...scope, key });
      } catch (error) {
        try {
          await driver.delete(key);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "Storage upload cleanup failed.",
          );
        }
        throw error;
      }
      return details;
    },

    async download(entity: Entity, id: string): Promise<Response> {
      const { object } = await resolveObject(entity, id, "download");
      if (
        object.scanStatus !== "CLEAN" ||
        object.retainUntil.getTime() <= now()
      ) {
        throw notFound();
      }
      const bytes = await driver.read(object.key);
      if (object.retainUntil.getTime() <= now()) throw notFound();
      return new Response(bytes, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Disposition": `attachment; filename="arquivo.${formats[object.mime]}"`,
          "Content-Type": object.mime,
          ...(object.mime === "application/xml"
            ? { "Content-Security-Policy": "sandbox; default-src 'none'" }
            : {}),
          "X-Content-Type-Options": "nosniff",
        },
      });
    },

    async delete(entity: Entity, id: string): Promise<void> {
      const { scope, object } = await resolveObject(entity, id, "delete");
      await driver.delete(object.key);
      await metadata.delete(scope, id);
    },
  };
}
