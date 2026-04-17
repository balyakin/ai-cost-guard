import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema.ts";

export function createDb(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required.");
  }

  const sql = postgres(databaseUrl, {
    max: 10,
    prepare: false,
  });

  const db = drizzle(sql, {
    schema,
  });

  return { db, sql };
}

export type Database = ReturnType<typeof createDb>["db"];
