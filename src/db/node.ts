import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Engine } from "./client";

/** Tests and evals: the SQLite built into Node, in memory. Nothing to install. */
export function nodeEngine(file = ":memory:"): Engine & { close: () => void } {
  const sqlite = new DatabaseSync(file);
  sqlite.exec("PRAGMA foreign_keys = ON");
  let queue: Promise<unknown> = Promise.resolve();
  return {
    run(sql, params) {
      const statement = sqlite.prepare(sql);
      statement.setReturnArrays(true);
      return statement.all(...(params as SQLInputValue[])) as unknown as unknown[][];
    },
    script: (sql) => sqlite.exec(sql),
    /** One at a time, like a Durable Object, which never runs two requests' storage work at once. */
    transaction<T>(work: () => Promise<T>): Promise<T> {
      const result = queue.then(async () => {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          const value = await work();
          sqlite.exec("COMMIT");
          return value;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      });
      queue = result.catch(() => {});
      return result;
    },
    close: () => sqlite.close(),
  };
}
