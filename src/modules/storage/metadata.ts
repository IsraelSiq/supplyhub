import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { privateStorageObjects } from "@/db/schema";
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

export const storageMetadata: StorageMetadata = {
  async insert({ entity, ...object }) {
    await getDb()
      .insert(privateStorageObjects)
      .values({
        ...object,
        entityType: entity.type,
        entityId: entity.id,
      });
  },
  async find(scope, id) {
    const [row] = await getDb()
      .select()
      .from(privateStorageObjects)
      .where(matchObject(scope, id));
    if (!row) return undefined;
    const { entityType, entityId, ...object } = row;
    return { ...object, entity: { type: entityType, id: entityId } };
  },
  async delete(scope, id) {
    await getDb().delete(privateStorageObjects).where(matchObject(scope, id));
  },
};
