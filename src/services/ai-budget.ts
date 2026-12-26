import { eq, sql } from "drizzle-orm";
import { aiSpend } from "@/db/schema";
import type { Ctx } from "./context";

/** Cloudflare's free allowance starts again at midnight UTC, and so does ours. */
const today = (ctx: Ctx) => ctx.now().toISOString().slice(0, 10);

export async function spentToday(ctx: Ctx): Promise<number> {
  const [row] = await ctx.db.select({ usd: aiSpend.usd }).from(aiSpend).where(eq(aiSpend.day, today(ctx)));
  return row?.usd ?? 0;
}

export async function addSpend(ctx: Ctx, usd: number): Promise<void> {
  if (usd > 0) await ctx.db.insert(aiSpend).values({ day: today(ctx), usd }).onConflictDoUpdate({ target: aiSpend.day, set: { usd: sql`${aiSpend.usd} + ${usd}` } });
}
