import { count } from "drizzle-orm";
import { dishes } from "@/db/schema";
import { publicRoute } from "@/lib/http";

export const dynamic = "force-dynamic";
export const GET = publicRoute(async (ctx) => {
  const [row] = await ctx.db.select({ n: count() }).from(dishes);
  return { ok: row!.n === 3000, dishes: row!.n };
});
