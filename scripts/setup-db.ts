/** Creates the tables and loads the dataset. Safe to run again. Usage: DATABASE_URL=... npm run db:setup */
import { connectPostgres } from "../src/db/client";
import { seedCatalogue } from "../src/db/seed";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first. Without it, local development uses a built-in database and needs no setup.");
  process.exit(1);
}
const { db, migrate, close } = await connectPostgres(url);
await migrate();
const { seeded } = await seedCatalogue(db);
console.log(seeded ? "Tables created and dataset loaded." : "Tables are up to date; dataset was already loaded.");
await close();
