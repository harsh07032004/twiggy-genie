import { and, eq, gt } from "drizzle-orm";
import type { Store } from "@/db/client";
import { chats, groupGuests, groupOrders, type UserRow, users } from "@/db/schema";
import { ALLERGENS, stricter } from "@/domain/diet";
import { DomainError } from "@/domain/errors";

/** Everything a service needs from the outside world. Tests pass their own clock. */
export type Ctx = Store & { now: () => Date };

/**
 * The user as every shop rule sees them. The allergies of everyone in a group order, and any allergy or stricter diet
 * the user mentioned to Genie in this chat, are added here, in one place, so search, cart, preview and order all
 * respect them.
 */
export async function loadUser(ctx: Ctx, userId: string): Promise<UserRow> {
  const [[user], guests, [chat]] = await Promise.all([
    ctx.db.select().from(users).where(eq(users.id, userId)),
    ctx.db
      .select({ allergens: groupGuests.allergens })
      .from(groupGuests)
      .innerJoin(groupOrders, eq(groupOrders.id, groupGuests.groupId))
      .where(and(eq(groupOrders.hostId, userId), gt(groupOrders.expiresAt, ctx.now()))),
    ctx.db.select({ memory: chats.memory }).from(chats).where(eq(chats.userId, userId)),
  ]);
  if (!user) throw new DomainError("UNAUTHENTICATED", "This account no longer exists.");
  const everyone = new Set([...user.allergens, ...guests.flatMap((g) => g.allergens), ...(chat?.memory.avoid ?? [])]);
  return { ...user, diet: stricter(user.diet, chat?.memory.diet), allergens: ALLERGENS.filter((a) => everyone.has(a)) };
}

export function hourInIndia(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));
}
