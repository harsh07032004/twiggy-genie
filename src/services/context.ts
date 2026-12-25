import { and, eq, gt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { groupGuests, groupOrders, type UserRow, users } from "@/db/schema";
import { ALLERGENS } from "@/domain/diet";
import { DomainError } from "@/domain/errors";

/** Everything a service needs from the outside world. Tests pass their own clock. */
export type Ctx = { db: Db; now: () => Date };

/**
 * The user as every shop rule sees them. During a group order the allergies of everyone at the table
 * are added here, in one place, so search, cart, preview and order all protect the whole group.
 */
export async function loadUser(ctx: Ctx, userId: string): Promise<UserRow> {
  const [[user], guests] = await Promise.all([
    ctx.db.select().from(users).where(eq(users.id, userId)),
    ctx.db
      .select({ allergens: groupGuests.allergens })
      .from(groupGuests)
      .innerJoin(groupOrders, eq(groupOrders.id, groupGuests.groupId))
      .where(and(eq(groupOrders.hostId, userId), gt(groupOrders.expiresAt, ctx.now()))),
  ]);
  if (!user) throw new DomainError("UNAUTHENTICATED", "This account no longer exists.");
  const everyone = new Set([...user.allergens, ...guests.flatMap((g) => g.allergens)]);
  return { ...user, allergens: ALLERGENS.filter((a) => everyone.has(a)) };
}

export function hourInIndia(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
}
