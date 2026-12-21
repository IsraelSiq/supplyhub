import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertObjectKey, type StorageDriver } from "./service";

export function createLocalDriver(directory: string): StorageDriver {
  function path(key: string) {
    assertObjectKey(key);
    return join(directory, key);
  }

  return {
    async put(key, bytes) {
      const target = path(key);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
    },
    async read(key) {
      return new Uint8Array(await readFile(path(key)));
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
  };
}
