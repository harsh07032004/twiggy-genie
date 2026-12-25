import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, lte } from "drizzle-orm";
import type { z } from "zod";
import type { addInput, joinInput, searchInput } from "@/contracts";
import { dishes, groupGuests, groupOrders, users } from "@/db/schema";
import { parseAllergens, parseDiet } from "@/domain/diet";
import { DomainError } from "@/domain/errors";
import { reasonsFor, vetoesFor } from "@/domain/safety";
import { addToCart, viewCart } from "./cart";
import type { Ctx } from "./context";
import { searchRestaurants } from "./search";

/**
 * GROUP ORDERS
 *
 * The host shares a link; friends add dishes to the host's cart, and only the host can order.
 * Allergies are shared by the whole table (see loadUser), because people eat from each other's plates.
 * A guest's diet limits only what that guest can add.
 */
const LIFETIME_MS = 3 * 60 * 60 * 1000;
const MAX_GUESTS = 12;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function startGroup(ctx: Ctx, hostId: string) {
  const now = ctx.now();
  await ctx.db.delete(groupOrders).where(and(eq(groupOrders.hostId, hostId), lte(groupOrders.expiresAt, now)));
  await ctx.db
    .insert(groupOrders)
    .values({ id: randomBytes(12).toString("base64url"), hostId, expiresAt: new Date(now.getTime() + LIFETIME_MS) })
    .onConflictDoNothing();
  return (await groupOf(ctx, hostId))!;
}

export async function endGroup(ctx: Ctx, hostId: string): Promise<void> {
  await ctx.db.delete(groupOrders).where(eq(groupOrders.hostId, hostId));
}

/** The host's view: who joined and what they added. */
export async function groupOf(ctx: Ctx, hostId: string) {
  const [group] = await ctx.db.select().from(groupOrders).where(and(eq(groupOrders.hostId, hostId), gt(groupOrders.expiresAt, ctx.now())));
  if (!group) return null;
  const guests = await ctx.db.select().from(groupGuests).where(eq(groupGuests.groupId, group.id)).orderBy(asc(groupGuests.createdAt));
  return {
    id: group.id,
    expires_at: group.expiresAt.toISOString(),
    guests: guests.map((g) => ({ name: g.name, diet: g.diet, allergens: g.allergens, added: g.added })),
  };
}

async function findGroup(ctx: Ctx, groupId: string) {
  const [row] = await ctx.db
    .select({ group: groupOrders, hostName: users.name, city: users.city })
    .from(groupOrders)
    .innerJoin(users, eq(users.id, groupOrders.hostId))
    .where(and(eq(groupOrders.id, groupId), gt(groupOrders.expiresAt, ctx.now())));
  if (!row) throw new DomainError("NOT_FOUND", "This group order has ended. Ask your friend for a new link.");
  return row;
}

export async function peekGroup(ctx: Ctx, groupId: string) {
  const { hostName, city } = await findGroup(ctx, groupId);
  return { host: hostName, city };
}

export async function joinGroup(ctx: Ctx, groupId: string, input: z.infer<typeof joinInput>) {
  const { group } = await findGroup(ctx, groupId);
  const guests = await ctx.db.select({ id: groupGuests.id }).from(groupGuests).where(eq(groupGuests.groupId, groupId));
  if (guests.length >= MAX_GUESTS) throw new DomainError("QUANTITY_LIMIT", `A group order can have up to ${MAX_GUESTS} guests.`);
  const token = randomBytes(24).toString("base64url");
  await ctx.db.insert(groupGuests).values({
    id: randomBytes(9).toString("base64url"), groupId: group.id, tokenHash: hash(token), name: input.name, diet: parseDiet(input.diet), allergens: parseAllergens(input.allergens), createdAt: ctx.now(),
  });
  return { guest_token: token };
}

async function findGuest(ctx: Ctx, groupId: string, token: string) {
  const { group, hostName } = await findGroup(ctx, groupId);
  const [guest] = await ctx.db.select().from(groupGuests).where(and(eq(groupGuests.groupId, groupId), eq(groupGuests.tokenHash, hash(token))));
  if (!guest) throw new DomainError("UNAUTHENTICATED", "Join this group order first.");
  return { group, hostName, guest };
}

/** The guest's screen. Shows dish names and quantities, but not the host's address or budget. */
export async function guestView(ctx: Ctx, groupId: string, token: string) {
  const { group, hostName, guest } = await findGuest(ctx, groupId, token);
  const [cart, host] = await Promise.all([viewCart(ctx, group.hostId), groupOf(ctx, group.hostId)]);
  return {
    host: hostName,
    you: { name: guest.name, diet: guest.diet, allergens: guest.allergens },
    restaurant: cart.restaurant,
    items: cart.items.map(({ dish_id, name, quantity, line_total }) => ({ dish_id, name, quantity, line_total })),
    total: cart.total,
    guests: host!.guests.map((g) => ({ name: g.name, added: g.added })),
  };
}

export async function guestSearch(ctx: Ctx, groupId: string, token: string, input: z.infer<typeof searchInput>) {
  const { group, guest } = await findGuest(ctx, groupId, token);
  const cart = await viewCart(ctx, group.hostId);
  // Once the cart has a restaurant, everyone orders from it.
  const result = await searchRestaurants(ctx, group.hostId, { query: input.query, max_price: 100_000, restaurant_name: cart.restaurant?.name, limit: 4 }, guest);
  return { restaurants: result.restaurants.map(({ restaurant_id, name, cuisine, dishes: list }) => ({ restaurant_id, name, cuisine, dishes: list })), notes: result.exact_match ? [] : ["No exact match. These are close."] };
}

export async function guestAdd(ctx: Ctx, groupId: string, token: string, input: z.infer<typeof addInput>) {
  const { group, guest } = await findGuest(ctx, groupId, token);
  const [dish] = await ctx.db.select().from(dishes).where(eq(dishes.id, input.dish_id));
  if (!dish) throw new DomainError("NOT_FOUND", "That dish doesn't exist.");
  const vetoes = vetoesFor(dish, guest);
  if (vetoes.length) throw new DomainError("DIET_BLOCKED", `Not added: ${dish.name} ${reasonsFor(vetoes).join(" and ")}.`);
  await addToCart(ctx, group.hostId, { dish_id: dish.id, quantity: input.quantity });
  await ctx.db.update(groupGuests).set({ added: [...guest.added, { dish_id: dish.id, name: dish.name, quantity: input.quantity }] }).where(eq(groupGuests.id, guest.id));
  return guestView(ctx, groupId, token);
}
