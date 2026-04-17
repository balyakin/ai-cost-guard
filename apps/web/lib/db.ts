import { createDb } from "@acg/db";

type DbHandle = ReturnType<typeof createDb>;

declare global {
  var __acgWebDb: DbHandle | undefined;
}

export function getDbHandle(): DbHandle {
  const existing = globalThis.__acgWebDb;
  if (existing) {
    return existing;
  }

  const created = createDb();

  if (process.env.NODE_ENV !== "production") {
    globalThis.__acgWebDb = created;
  }

  return created;
}

export function getDb() {
  return getDbHandle().db;
}
