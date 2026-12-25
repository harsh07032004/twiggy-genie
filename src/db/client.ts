import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { seedCatalogue } from "./seed";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const migrationsFolder = path.join(process.cwd(), "drizzle");

/** Production: any Postgres (we use Neon). Migrations run from scripts/setup-db.ts, not per request. */
export async function connectPostgres(url: string): Promise<{ db: Db; migrate: () => Promise<void>; close: () => Promise<void> }> {
  const [{ Pool }, { drizzle }, { migrate }] = await Promise.all([
    import("pg"),
    import("drizzle-orm/node-postgres"),
    import("drizzle-orm/node-postgres/migrator"),
  ]);
  const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000 });
  const db = drizzle(pool, { schema });
  return { db: db as unknown as Db, migrate: () => migrate(db, { migrationsFolder }), close: () => pool.end() };
}

/** Local development and tests: real Postgres compiled to WebAssembly, so there is nothing to install. */
export async function connectPglite(dataDir?: string): Promise<{ db: Db; close: () => Promise<void> }> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  if (dataDir) (await import("node:fs")).mkdirSync(path.dirname(dataDir), { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  await seedCatalogue(db as unknown as Db);
  return { db: db as unknown as Db, close: () => client.close() };
}

const globalForDb = globalThis as unknown as { twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  globalForDb.twiggyDb ??= open().catch((error) => {
    globalForDb.twiggyDb = undefined;
    throw error;
  });
  return globalForDb.twiggyDb;
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return (await connectPostgres(url)).db;
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
  return (await connectPglite(path.join(process.cwd(), ".data", "pg"))).db;
}
