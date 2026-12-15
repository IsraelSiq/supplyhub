import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as typeof globalThis & {
  __supplyhubPgClient?: postgres.Sql;
  __supplyhubDb?: Database;
};

export function getDb(): Database {
  if (globalForDb.__supplyhubDb) return globalForDb.__supplyhubDb;
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
  }
  const client = postgres(url, { max: 10 });
  const database = drizzle(client, { schema });
  globalForDb.__supplyhubPgClient = client;
  globalForDb.__supplyhubDb = database;
  return database;
}

export async function closeDb() {
  await globalForDb.__supplyhubPgClient?.end();
  globalForDb.__supplyhubPgClient = undefined;
  globalForDb.__supplyhubDb = undefined;
}

export { schema };
