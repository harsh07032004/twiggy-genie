import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cartItems, carts, type DishRow, dishes, type RestaurantRow, restaurants, type UserRow } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { etaMinutes, travelMinutes } from "@/domain/geo";
import { reasonsFor, vetoesFor } from "@/domain/safety";
import { type Ctx, loadUser } from "./context";

/** Orders above this need a second, explicit yes. */
export const SECOND_CONFIRMATION_ABOVE = 2000;
export const MAX_QUANTITY = 50;

export type Line = { dish: DishRow; quantity: number };
export type LoadedCart = { user: UserRow; restaurant: RestaurantRow | null; lines: Line[] };

/** Takes a row lock on the cart so two simultaneous requests can't interleave. */
export async function lockCart(db: Db, userId: string): Promise<void> {
  await db.insert(carts).values({ userId }).onConflictDoNothing();
  await db.select().from(carts).where(eq(carts.userId, userId)).for("update");
}

export async function loadCart(ctx: Ctx, userId: string): Promise<LoadedCart> {
  const user = await loadUser(ctx, userId);
  const rows = await ctx.db
    .select({ dish: dishes, quantity: cartItems.quantity, restaurant: restaurants })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.dishId));
  return { user, restaurant: rows[0]?.restaurant ?? null, lines: rows.map(({ dish, quantity }) => ({ dish, quantity })) };
}

export type Check = { check: "allergens" | "diet" | "restaurant_open" | "delivery_area"; passed: boolean; detail: string };

/**
 * The order gate. Runs on live data every time a cart is shown, previewed or ordered, so a dish that
 * was fine when added is still caught if the profile, the menu or the opening status changed since.
 */
export function runChecks(cart: LoadedCart): Check[] {
  const { user, restaurant, lines } = cart;
  const problems = (code: "ALLERGEN_BLOCKED" | "DIET_BLOCKED") =>
    lines.flatMap(({ dish }) => {
      const vetoes = vetoesFor(dish, user).filter((v) => v.code === code);
      return vetoes.length ? [`${dish.name} ${reasonsFor(vetoes).join(" and ")}`] : [];
    });
  const allergy = problems("ALLERGEN_BLOCKED");
  const diet = problems("DIET_BLOCKED");
  const open = restaurant?.isOpen ?? true;
  const near = !restaurant || restaurant.city === user.city;
  return [
    { check: "allergens", passed: allergy.length === 0, detail: allergy.join("; ") || (user.allergens.length ? `No ${user.allergens.join(", ")} in any dish` : "No allergens on your profile") },
    { check: "diet", passed: diet.length === 0, detail: diet.join("; ") || `Every dish fits a ${user.diet} diet` },
    { check: "restaurant_open", passed: open, detail: open ? "Restaurant is taking orders" : `${restaurant!.name} is closed` },
    { check: "delivery_area", passed: near, detail: near ? `Delivers in ${user.city}` : `${restaurant!.name} is in ${restaurant!.city}, not ${user.city}` },
  ];
}

export function cartTotal(lines: readonly Line[]): number {
  return lines.reduce((sum, { dish, quantity }) => sum + dish.price * quantity, 0);
}

export function cartView(cart: LoadedCart) {
  const { user, restaurant, lines } = cart;
  const total = cartTotal(lines);
  const overBy = user.budget === null ? 0 : Math.max(0, total - user.budget);
  return {
    restaurant: restaurant ? { restaurant_id: restaurant.id, name: restaurant.name, is_open: restaurant.isOpen } : null,
    items: lines.map(({ dish, quantity }) => ({
      dish_id: dish.id, name: dish.name, quantity, unit_price: dish.price, line_total: dish.price * quantity,
      veg_type: dish.vegType, spice_level: dish.spiceLevel, allergens: dish.allergens,
    })),
    total,
    eta_minutes: restaurant ? etaMinutes(lines.map((l) => l.dish.prepMinutes), travelMinutes(restaurant, user)) : null,
    budget: { limit: user.budget, over_by: overBy, within_budget: overBy === 0 },
    needs_second_confirmation: total > SECOND_CONFIRMATION_ABOVE,
    problems: runChecks(cart).filter((c) => !c.passed).map((c) => c.detail),
  };
}
export type CartView = ReturnType<typeof cartView>;

export async function viewCart(ctx: Ctx, userId: string): Promise<CartView> {
  return cartView(await loadCart(ctx, userId));
}

export async function addToCart(
  ctx: Ctx,
  userId: string,
  input: { dish_id: string; quantity?: number; replace_cart?: boolean },
): Promise<CartView> {
  const quantity = input.quantity ?? 1;
  return ctx.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    await lockCart(db, userId);
    const cart = await loadCart({ ...ctx, db }, userId);
    const { user } = cart;

    const [row] = await db
      .select({ dish: dishes, restaurant: restaurants })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(dishes.id, input.dish_id.trim().toUpperCase()));
    if (!row) throw new DomainError("NOT_FOUND", `There is no dish with id ${input.dish_id.slice(0, 20)}. Use an id from search_restaurants or get_menu.`);
    const { dish, restaurant } = row;

    const vetoes = vetoesFor(dish, user);
    if (vetoes.length) {
      // An allergy matters more than a preference, so it decides the error code.
      const code = vetoes.some((v) => v.code === "ALLERGEN_BLOCKED") ? "ALLERGEN_BLOCKED" : "DIET_BLOCKED";
      throw new DomainError(code, `Not added: ${dish.name} ${reasonsFor(vetoes).join(" and ")}. This can't be overridden.`, {
        dish_id: dish.id,
        reasons: reasonsFor(vetoes),
        flagged_by: [...new Set(vetoes.map((v) => v.checker))],
      });
    }
    if (restaurant.city !== user.city) {
      throw new DomainError("OUT_OF_AREA", `Not added: ${restaurant.name} is in ${restaurant.city} and can't deliver to ${user.city}.`);
    }
    if (!restaurant.isOpen) throw new DomainError("RESTAURANT_CLOSED", `Not added: ${restaurant.name} is closed right now.`);

    const switching = cart.restaurant && cart.restaurant.id !== restaurant.id;
    if (switching && !input.replace_cart) {
      throw new DomainError(
        "DIFFERENT_RESTAURANT",
        `The cart has items from ${cart.restaurant!.name}. One order can only come from one restaurant. Ask the user, then call again with replace_cart: true to start over with ${restaurant.name}.`,
      );
    }
    if (input.replace_cart) await db.delete(cartItems).where(eq(cartItems.userId, userId));

    const already = input.replace_cart ? 0 : (cart.lines.find((l) => l.dish.id === dish.id)?.quantity ?? 0);
    await writeQuantity(db, userId, dish.id, already + quantity, ctx.now());
    await db.update(carts).set({ restaurantId: restaurant.id, updatedAt: ctx.now() }).where(eq(carts.userId, userId));
    return cartView(await loadCart({ ...ctx, db }, userId));
  });
}

/** Sets an exact quantity for a dish already in the cart. Zero removes it. */
export async function updateCartItem(ctx: Ctx, userId: string, input: { dish_id: string; quantity: number }): Promise<CartView> {
  return ctx.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    await lockCart(db, userId);
    const cart = await loadCart({ ...ctx, db }, userId);
    const dishId = input.dish_id.trim().toUpperCase();
    if (!cart.lines.some((l) => l.dish.id === dishId)) throw new DomainError("NOT_FOUND", `${dishId.slice(0, 20)} is not in the cart.`);
    await writeQuantity(db, userId, dishId, input.quantity, ctx.now());
    return cartView(await loadCart({ ...ctx, db }, userId));
  });
}

export async function clearCart(ctx: Ctx, userId: string): Promise<CartView> {
  await ctx.db.delete(cartItems).where(eq(cartItems.userId, userId));
  return viewCart(ctx, userId);
}

async function writeQuantity(db: Db, userId: string, dishId: string, quantity: number, now: Date) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) {
    throw new DomainError("QUANTITY_LIMIT", `Quantity must be between 1 and ${MAX_QUANTITY} per dish.`);
  }
  if (quantity === 0) {
    await db.delete(cartItems).where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)));
    return;
  }
  await db
    .insert(cartItems)
    .values({ userId, dishId, quantity, addedAt: now })
    .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });
}
