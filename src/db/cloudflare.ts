import type { Engine } from "./client";

/** Production: the SQLite database that lives inside our Durable Object, on the same machine as the code. */
export function cloudflareEngine(storage: DurableObjectStorage): Engine {
  storage.sql.exec("PRAGMA foreign_keys = ON");
  return {
    run: (sql, params) => [...storage.sql.exec(sql, ...params).raw()] as unknown[][],
    script: (sql) => void storage.sql.exec(sql),
    transaction: (work) => storage.transaction(work),
  };
}
