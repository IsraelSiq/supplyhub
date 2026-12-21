import "server-only";

import { resolve } from "node:path";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { createLocalDriver } from "./local";
import { storageMetadata } from "./metadata";
import { createS3Driver } from "./s3";
import {
  assertObjectKey,
  createStorageService,
  defaultAllowedMimes,
  defaultMaxBytes,
  type Entity,
  type Scanner,
  type StorageDriver,
  type StorageMetadata,
  type StorageMime,
  type StorageOperation,
} from "./service";

export { StorageError, defaultAllowedMimes, defaultMaxBytes } from "./service";
export type { Entity, Scanner, StorageMime, StorageOperation } from "./service";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

let driver: StorageDriver | undefined;

function configuredDriver(): StorageDriver {
  if (driver) return driver;
  const production = process.env.NODE_ENV === "production";
  const kind = process.env.STORAGE_DRIVER ?? (production ? "s3" : "local");

  if (kind === "local" && !production) {
    driver = createLocalDriver(
      resolve(process.env.STORAGE_LOCAL_DIR ?? ".private-storage"),
    );
  } else if (kind === "s3") {
    const endpoint = new URL(required("STORAGE_S3_ENDPOINT"));
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new Error("STORAGE_S3_ENDPOINT must be an HTTPS endpoint.");
    }
    driver = createS3Driver({
      endpoint: endpoint.href,
      bucket: required("STORAGE_S3_BUCKET"),
      region: required("STORAGE_S3_REGION"),
      accessKeyId: required("STORAGE_S3_ACCESS_KEY_ID"),
      secretAccessKey: required("STORAGE_S3_SECRET_ACCESS_KEY"),
    });
  } else {
    throw new Error("Invalid STORAGE_DRIVER (production requires S3).");
  }
  return driver;
}

export async function readStoredObjectKey(
  key: string,
): Promise<Uint8Array<ArrayBuffer>> {
  assertObjectKey(key);
  return configuredDriver().read(key);
}

export async function deleteStoredObjectKey(key: string): Promise<boolean> {
  try {
    assertObjectKey(key);
    await configuredDriver().delete(key);
    return true;
  } catch {
    return false;
  }
}

export function getConfiguredStorageMaxBytes(): number {
  const maxBytes = Number(process.env.STORAGE_MAX_BYTES ?? defaultMaxBytes);
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 2_147_483_647
  ) {
    throw new Error("Invalid STORAGE_MAX_BYTES.");
  }
  return maxBytes;
}

export function createPrivateStorage(
  authorizeEntity: (
    viewer: Viewer,
    entity: Entity,
    operation: StorageOperation,
  ) => Promise<boolean>,
  scan?: Scanner,
  options?: { allowedMimes?: readonly StorageMime[] },
) {
  return createScopedPrivateStorage(
    async (entity, operation) => {
      const viewer = await currentViewer();
      if (!viewer || !(await authorizeEntity(viewer, entity, operation))) {
        return null;
      }
      return viewer.organizationId;
    },
    scan,
    options,
  );
}

export function createScopedPrivateStorage(
  authorize: (
    entity: Entity,
    operation: StorageOperation,
  ) => Promise<string | null>,
  scan?: Scanner,
  options?: {
    allowedMimes?: readonly StorageMime[];
    maxBytes?: number;
    metadata?: StorageMetadata;
  },
) {
  const maxBytes = getConfiguredStorageMaxBytes();
  return createStorageService({
    driver: configuredDriver(),
    metadata: options?.metadata ?? storageMetadata,
    maxBytes: Math.min(maxBytes, options?.maxBytes ?? maxBytes),
    scan,
    allowedMimes: options?.allowedMimes ?? defaultAllowedMimes,
    authorize,
  });
}
