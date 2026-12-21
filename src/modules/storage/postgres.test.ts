import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { privateStorageObjects } from "@/db/schema";
import {
  createTestDatabase,
  managementUrl,
  registerCompany,
} from "../../../tests/support/postgres";
import { createPrivateStorage } from ".";

vi.mock("server-only", () => ({}));
const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.token }) }),
}));

describe.skipIf(!managementUrl)("private storage with PostgreSQL", () => {
  let cleanup: (() => Promise<void>) | undefined;
  let directory: string | undefined;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "supplyhub-storage-db-"));
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("STORAGE_LOCAL_DIR", directory);
    cleanup = await createTestDatabase("supplyhub_storage_test");
  });

  afterAll(async () => {
    await cleanup?.();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("persists metadata and scopes reads and deletes by authenticated organization and entity", async () => {
    const owner = await registerCompany(7401, "BUYER");
    const other = await registerCompany(7402, "BUYER");
    const entity = { type: "document", id: randomUUID() };
    const storage = createPrivateStorage(
      async (_viewer, target) => target.type === "document",
      async () => "CLEAN",
    );
    const data = "%PDF-1.7\n";
    const file = new File([data], "user-supplied.pdf");
    const retainUntil = new Date("2099-01-01T00:00:00Z");
    cookie.token = owner.token;
    const uploaded = await storage.upload(entity, file, retainUntil);
    const [row] = await getDb()
      .select()
      .from(privateStorageObjects)
      .where(eq(privateStorageObjects.id, uploaded.id));
    expect(row).toMatchObject({
      organizationId: owner.organizationId,
      entityId: entity.id,
      entityType: entity.type,
      mime: "application/pdf",
      sizeBytes: file.size,
      retainUntil,
      sha256: createHash("sha256").update(data).digest("hex"),
      scanStatus: "CLEAN",
    });
    expect(uploaded).not.toHaveProperty("key");
    expect(row.key).not.toBe(uploaded.id);
    expect(await readdir(directory!)).toEqual([row.key]);

    cookie.token = other.token;
    await expect(storage.download(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(storage.delete(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    cookie.token = undefined;
    await expect(storage.download(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    cookie.token = owner.token;
    for (const wrongEntity of [
      { ...entity, id: randomUUID() },
      { ...entity, type: "other" },
    ]) {
      await expect(
        storage.download(wrongEntity, uploaded.id),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(await (await storage.download(entity, uploaded.id)).text()).toBe(
      data,
    );
    await storage.delete(entity, uploaded.id);
    await expect(storage.download(entity, uploaded.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(await readdir(directory!)).toEqual([]);
  });
});
