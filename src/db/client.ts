import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { MIGRATIONS } from "./migrations";
import * as schema from "./schema";
import { seedCatalogue } from "./seed";

export type Db = SqliteRemoteDatabase<typeof schema>;

/** The three things we need from a SQLite engine. Cloudflare and Node each provide them their own way. */
export type Engine = {
  /** Runs one statement and returns rows as plain arrays. */
  run(sql: string, params: unknown[]): unknown[][];
  /** Runs several statements without results. Used by migrations. */
  script(sql: string): void;
  /** Everything inside commits together or not at all. */
  transaction<T>(work: () => Promise<T>): Promise<T>;
};

export type Store = { db: Db; transaction: Engine["transaction"] };

/** The same queries run on both engines, so the tests exercise the code that ships. */
export async function openStore(engine: Engine): Promise<Store> {
  await migrate(engine);
  const db = drizzle(
    async (sql, params, method) => {
      const rows = engine.run(sql, params);
      return { rows: method === "get" ? (rows[0] as unknown[]) : rows };
    },
    { schema },
  );
  await seedCatalogue({ db, transaction: engine.transaction });
  return { db, transaction: engine.transaction };
}

async function migrate(engine: Engine): Promise<void> {
  engine.script("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)");
  const done = new Set(engine.run("SELECT name FROM migrations", []).map(([name]) => name));
  for (const { name, sql } of MIGRATIONS) {
    if (done.has(name)) continue;
    await engine.transaction(async () => {
      engine.script(sql);
      engine.run("INSERT INTO migrations (name) VALUES (?)", [name]);
    });
  }
}
