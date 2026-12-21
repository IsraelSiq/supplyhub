import { and, eq } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { privateStorageObjects } from "@/db/schema";
import type { Transaction } from "@/modules/auth-orgs/session";
import type { StorageMetadata, StoredObject } from "./service";

function matchObject(
  { organizationId, entity }: Pick<StoredObject, "organizationId" | "entity">,
  id: string,
) {
  return and(
    eq(privateStorageObjects.id, id),
    eq(privateStorageObjects.organizationId, organizationId),
    eq(privateStorageObjects.entityType, entity.type),
    eq(privateStorageObjects.entityId, entity.id),
  );
}

export function createStorageMetadata(
  db: () => Database | Transaction,
): StorageMetadata {
  return {
    async insert({ entity, ...object }) {
      await db()
        .insert(privateStorageObjects)
        .values({
          ...object,
          entityType: entity.type,
          entityId: entity.id,
        });
    },
    async find(scope, id) {
      const [row] = await db()
        .select()
        .from(privateStorageObjects)
        .where(matchObject(scope, id));
      if (!row) return undefined;
      const { entityType, entityId, ...object } = row;
      return { ...object, entity: { type: entityType, id: entityId } };
    },
    async delete(scope, id) {
      await db().delete(privateStorageObjects).where(matchObject(scope, id));
    },
  };
}

export const storageMetadata = createStorageMetadata(getDb);
