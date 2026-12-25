import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { type UserRow, users } from "@/db/schema";
import { DomainError } from "@/domain/errors";

/** Everything a service needs from the outside world. Tests pass their own clock. */
export type Ctx = { db: Db; now: () => Date };

export async function loadUser(ctx: Ctx, userId: string): Promise<UserRow> {
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new DomainError("UNAUTHENTICATED", "This account no longer exists.");
  return user;
}

export function hourInIndia(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
}
