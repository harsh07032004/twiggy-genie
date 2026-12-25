/**
 * Creates the tables, loads the dataset and adds the two public demo accounts. Safe to run again.
 * Usage: DATABASE_URL=... npm run db:setup   (Vercel runs it before every build)
 */
import { connectPostgres } from "../src/db/client";
import { seedCatalogue } from "../src/db/seed";
import { DomainError } from "../src/domain/errors";
import { signUp } from "../src/services/auth";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first. Without it, local development uses a built-in database and needs no setup.");
  process.exit(1);
}
const { db, migrate, close } = await connectPostgres(url);
await migrate();
const { seeded } = await seedCatalogue(db);
console.log(seeded ? "Tables created and dataset loaded." : "Tables are up to date; dataset was already loaded.");

// Deliberately public: these are the test logins in the README, with nothing private behind them.
const demo = [
  { email: "asha@demo.twiggy.example", name: "Asha", diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500, address_line: "12 Church Street" },
  { email: "kabir@demo.twiggy.example", name: "Kabir", diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: null, address_line: "4 Beach Road" },
];
for (const account of demo) {
  await signUp({ db, now: () => new Date() }, { ...account, password: "order-with-genie" }).catch((error) => {
    if (!(error instanceof DomainError && error.code === "EMAIL_TAKEN")) throw error;
  });
}
console.log("Demo accounts are ready.");
await close();
