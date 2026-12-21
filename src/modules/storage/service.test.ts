import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildXlsxBuffer, XLSX_MIME } from "@/modules/ingestion/xlsx";
import { createLocalDriver } from "./local";
import {
  createStorageService,
  defaultMaxBytes,
  type StorageMetadata,
} from "./service";

const entity = { type: "document", id: randomUUID() };
const pdf = new File(["%PDF-1.7\n"], "document.pdf", { type: "text/plain" });

describe("private storage", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "supplyhub-storage-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function setup(scan?: Parameters<typeof createStorageService>[0]["scan"]) {
    const driver = createLocalDriver(directory);
    const read = vi.spyOn(driver, "read");
    const objects = new Map();
    const metadata: StorageMetadata = {
      async insert(object) {
        objects.set(object.id, object);
      },
      async find(_scope, id) {
        return objects.get(id);
      },
      async delete(_scope, id) {
        objects.delete(id);
      },
    };
    const now = vi.fn(() => 0);
    const storage = createStorageService({
      driver,
      metadata,
      authorize: async () => randomUUID(),
      scan,
      now,
    });
    return { storage, read, now };
  }

  it("rejects an upload over 10 MiB before reading its content", async () => {
    const { storage } = setup();
    const file = new File([new Uint8Array(defaultMaxBytes + 1)], "large.pdf");
    const read = vi.spyOn(file, "arrayBuffer");
    await expect(
      storage.upload(entity, file, new Date(1000)),
    ).rejects.toMatchObject({
      status: 413,
    });
    expect(read).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it.each([
    new File(["<html>not an image"], "fake.png", { type: "image/png" }),
    new File(["%PDF-1.7\n"], "fake.png", { type: "image/png" }),
  ])("rejects a fake extension or declared MIME", async (file) => {
    const { storage } = setup();
    await expect(
      storage.upload(entity, file, new Date(1000)),
    ).rejects.toMatchObject({
      status: 415,
    });
    expect(await readdir(directory)).toEqual([]);
  });

  it.each([
    [pdf, "application/pdf"],
    [
      new File([Buffer.from("89504e470d0a1a0a", "hex")], "image.PNG"),
      "image/png",
    ],
    [new File([Buffer.from("ffd8ff", "hex")], "image.jpeg"), "image/jpeg"],
    [new File(["RIFF\x10\0\0\0WEBPVP8 "], "image.webp"), "image/webp"],
  ] as const)(
    "detects the MIME type from the permitted binary signatures",
    async (file, mime) => {
      const { storage } = setup(async () => "CLEAN");
      const uploaded = await storage.upload(entity, file, new Date(1000));
      const response = await storage.download(entity, uploaded.id);
      expect(response.headers.get("content-type")).toBe(mime);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("content-disposition")).toMatch(
        /^attachment; /,
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.arrayBuffer()).toEqual(await file.arrayBuffer());
    },
  );

  it("denies expired access before reading from the driver", async () => {
    const { storage, now, read } = setup(async () => "CLEAN");
    const uploaded = await storage.upload(entity, pdf, new Date(1000));
    now.mockReturnValue(1000);
    await expect(storage.download(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(read).not.toHaveBeenCalled();
    await storage.delete(entity, uploaded.id);
    expect(await readdir(directory)).toEqual([]);
  });

  it("quarantines uploads without a scanner and rejects infected uploads", async () => {
    const { storage, read } = setup();
    const uploaded = await storage.upload(entity, pdf, new Date(1000));
    expect(uploaded.scanStatus).toBe("PENDING");
    await expect(storage.download(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(read).not.toHaveBeenCalled();
    const rejected = setup(async () => "REJECTED");
    await expect(
      rejected.storage.upload(entity, pdf, new Date(1000)),
    ).rejects.toMatchObject({
      status: 422,
    });
    expect(await readdir(directory)).toHaveLength(1);
  });

  it("rejects JSON by default and accepts valid JSON only when explicitly allowed", async () => {
    const jsonFile = new File(['{"ok":true}'], "export.json", {
      type: "application/json",
    });
    const { storage: defaultStorage } = setup(async () => "CLEAN");
    await expect(
      defaultStorage.upload(entity, jsonFile, new Date(1000)),
    ).rejects.toMatchObject({ status: 415 });

    const driver = createLocalDriver(directory);
    const objects = new Map();
    const jsonStorage = createStorageService({
      driver,
      metadata: {
        async insert(object) {
          objects.set(object.id, object);
        },
        async find(_scope, id) {
          return objects.get(id);
        },
        async delete(_scope, id) {
          objects.delete(id);
        },
      },
      authorize: async () => randomUUID(),
      scan: async () => "CLEAN",
      allowedMimes: ["application/json"],
      now: () => 0,
    });

    const invalidJson = new File(["not-json"], "export.json");
    await expect(
      jsonStorage.upload(entity, invalidJson, new Date(1000)),
    ).rejects.toMatchObject({ status: 415 });

    const uploaded = await jsonStorage.upload(entity, jsonFile, new Date(1000));
    const response = await jsonStorage.download(entity, uploaded.id);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.text()).toBe('{"ok":true}');
  });

  it("blocks XLSX on default storage and accepts valid OOXML XLSX only when explicitly allowed", async () => {
    const xlsxBytes = buildXlsxBuffer([
      {
        name: "Catalogo",
        rows: [
          ["sku", "product_name"],
          ["SKU-1", "Item"],
        ],
      },
    ]);
    const xlsxFile = new File([new Uint8Array(xlsxBytes)], "catalogo.xlsx", {
      type: XLSX_MIME,
    });

    const { storage: defaultStorage } = setup(async () => "CLEAN");
    await expect(
      defaultStorage.upload(entity, xlsxFile, new Date(1000)),
    ).rejects.toMatchObject({ status: 415 });

    const objects = new Map();
    const importStorage = createStorageService({
      driver: createLocalDriver(directory),
      metadata: {
        async insert(object) {
          objects.set(object.id, object);
        },
        async find(_scope, id) {
          return objects.get(id);
        },
        async delete(_scope, id) {
          objects.delete(id);
        },
      },
      authorize: async () => randomUUID(),
      scan: async () => "CLEAN",
      allowedMimes: [XLSX_MIME],
      now: () => 0,
    });

    const fakeZip = new File(
      [Buffer.from("PK\x03\x04not-an-xlsx")],
      "fake.xlsx",
      {
        type: XLSX_MIME,
      },
    );
    await expect(
      importStorage.upload(entity, fakeZip, new Date(1000)),
    ).rejects.toMatchObject({ status: 415 });

    const uploaded = await importStorage.upload(
      entity,
      xlsxFile,
      new Date(1000),
    );
    expect(uploaded.mime).toBe(XLSX_MIME);
  });
});
