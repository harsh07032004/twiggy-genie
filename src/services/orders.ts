import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cartItems, confirmations, groupOrders, type OrderRow, orders, restaurants, type SafetyReceipt } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { travelMinutes } from "@/domain/geo";
import { isCancellable, planSchedule, statusAt } from "@/domain/lifecycle";
import { cartTotal, cartView, type LoadedCart, loadCart, lockCart, runChecks, SECOND_CONFIRMATION_ABOVE } from "./cart";
import type { Ctx } from "./context";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/** A hash of everything the user agreed to. If any of it changes, their "yes" no longer counts. */
function fingerprint({ user, restaurant, lines }: LoadedCart): string {
  const agreed = {
    restaurant: restaurant?.id,
    items: lines.map((l) => [l.dish.id, l.quantity, l.dish.price]).sort(),
    address: [user.addressLine, user.city, user.lat, user.lng],
    diet: user.diet,
    allergens: [...user.allergens].sort(),
  };
  return createHash("sha256").update(JSON.stringify(agreed)).digest("hex");
}

/** Throws unless the cart can be ordered this second. */
function assertOrderable(cart: LoadedCart): asserts cart is LoadedCart & { restaurant: NonNullable<LoadedCart["restaurant"]> } {
  if (!cart.restaurant || cart.lines.length === 0) throw new DomainError("EMPTY_CART", "The cart is empty. Add a dish first.");
  const failed = runChecks(cart).filter((c) => !c.passed);
  if (failed.length) {
    throw new DomainError("CART_BLOCKED", `This cart can't be ordered: ${failed.map((f) => f.detail).join("; ")}.`, { failed_checks: failed });
  }
}

async function issueConfirmation(db: Db, cart: LoadedCart, stage: 1 | 2, now: Date) {
  const id = `cnf_${randomBytes(24).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
  await db.insert(confirmations).values({ id, userId: cart.user.id, stage, fingerprint: fingerprint(cart), total: cartTotal(cart.lines), expiresAt, createdAt: now });
  return { id, expiresAt };
}

export async function previewOrder(ctx: Ctx, userId: string) {
  const cart = await loadCart(ctx, userId);
  assertOrderable(cart);
  const { id, expiresAt } = await issueConfirmation(ctx.db, cart, 1, ctx.now());
  const view = cartView(cart);
  const warnings: string[] = [];
  if (!view.budget.within_budget) warnings.push(`This is ₹${view.budget.over_by} over your default budget of ₹${view.budget.limit}.`);
  if (view.needs_second_confirmation) warnings.push(`This order is above ₹${SECOND_CONFIRMATION_ABOVE}, so you will be asked to confirm twice.`);
  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    restaurant: { restaurant_id: cart.restaurant.id, name: cart.restaurant.name },
    items: view.items,
    total: view.total,
    eta_minutes: view.eta_minutes!,
    deliver_to: `${cart.user.addressLine}, ${cart.user.city}`,
    budget: view.budget,
    needs_second_confirmation: view.needs_second_confirmation,
    checks: runChecks(cart),
    warnings,
    next_step: "Show this to the user. Call place_order with this confirmation_id only after they clearly say yes.",
  };
}

export async function placeOrder(ctx: Ctx, userId: string, confirmationId: string) {
  return ctx.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    const now = ctx.now();
    await lockCart(db, userId);

    // One atomic UPDATE checks owner, expiry and single use, so two calls at once can't both win.
    const [confirmation] = await db
      .update(confirmations)
      .set({ consumedAt: now })
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, userId), isNull(confirmations.consumedAt), gt(confirmations.expiresAt, now)))
      .returning();
    if (!confirmation) throw await explainRejection(db, userId, confirmationId);

    const cart = await loadCart({ ...ctx, db }, userId);
    if (fingerprint(cart) !== confirmation.fingerprint) {
      throw new DomainError("CONFIRMATION_STALE", "The cart, prices or profile changed after this preview. Call preview_order again and show the user the new total.");
    }
    assertOrderable(cart);

    const total = cartTotal(cart.lines);
    if (total > SECOND_CONFIRMATION_ABOVE && confirmation.stage < 2) {
      const next = await issueConfirmation(db, cart, 2, now);
      return {
        status: "SECOND_CONFIRMATION_REQUIRED" as const,
        order: null,
        confirmation_id: next.id,
        expires_at: next.expiresAt.toISOString(),
        message: `Not ordered yet. ₹${total} is above ₹${SECOND_CONFIRMATION_ABOVE}. Ask the user to confirm this amount again, then call place_order with the new confirmation_id.`,
      };
    }

    const view = cartView(cart);
    const travel = travelMinutes(cart.restaurant, cart.user);
    const receipt: SafetyReceipt = {
      checked_at: now.toISOString(),
      diet: cart.user.diet,
      allergens: cart.user.allergens,
      checks: [
        ...runChecks(cart),
        { check: "confirmation", passed: true, detail: `User confirmed this exact cart${confirmation.stage === 2 ? " twice" : ""}` },
      ],
    };
    const [order] = await db
      .insert(orders)
      .values({
        id: `ord_${randomBytes(9).toString("base64url")}`,
        userId,
        restaurantId: cart.restaurant.id,
        confirmationId: confirmation.id,
        items: view.items.map(({ dish_id, name, quantity, unit_price, line_total }) => ({ dish_id, name, quantity, unit_price, line_total })),
        total,
        addressLine: cart.user.addressLine,
        city: cart.user.city,
        etaMinutes: view.eta_minutes!,
        safetyReceipt: receipt,
        ...planSchedule(now, view.eta_minutes! - travel, travel),
      })
      .returning();
    await db.delete(cartItems).where(eq(cartItems.userId, userId));
    await db.delete(groupOrders).where(eq(groupOrders.hostId, userId));
    return {
      status: "ORDER_PLACED" as const,
      order: orderView(order!, cart.restaurant.name, now),
      confirmation_id: null,
      expires_at: null,
      message: `Order placed with ${cart.restaurant.name}. Total ₹${total}, arriving in about ${view.eta_minutes} minutes.`,
    };
  });
}

/** Another user's id gets the same answer as a made-up one, so ids can't be probed. */
async function explainRejection(db: Db, userId: string, id: string): Promise<DomainError> {
  const [row] = await db.select().from(confirmations).where(and(eq(confirmations.id, id), eq(confirmations.userId, userId)));
  if (!row) return new DomainError("CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order and show the user the cart first.");
  if (row.consumedAt) {
    const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, id));
    return new DomainError("CONFIRMATION_USED", order ? `This confirmation was already used for order ${order.id}. No second order was placed.` : "This confirmation was already used.", order ? { order_id: order.id } : {});
  }
  return new DomainError("CONFIRMATION_EXPIRED", "This confirmation expired. Call preview_order again and ask the user to confirm.");
}

export function orderView(order: OrderRow, restaurantName: string, now: Date) {
  const status = statusAt(order, now);
  const planned = [
    ["PLACED", order.placedAt],
    ["ACCEPTED", order.acceptedAt],
    ["PREPARING", order.preparingAt],
    ["OUT_FOR_DELIVERY", order.outForDeliveryAt],
    ["DELIVERED", order.deliveredAt],
  ] as const;
  const end = order.cancelledAt ?? now;
  const timeline: { status: string; at: string }[] = planned.filter(([, at]) => at <= end).map(([s, at]) => ({ status: s, at: at.toISOString() }));
  if (order.cancelledAt) timeline.push({ status: "CANCELLED", at: order.cancelledAt.toISOString() });

  const span = order.deliveredAt.getTime() - order.placedAt.getTime();
  const left = Math.max(0, order.deliveredAt.getTime() - now.getTime());
  return {
    order_id: order.id,
    status,
    restaurant: { restaurant_id: order.restaurantId, name: restaurantName },
    items: order.items,
    total: order.total,
    deliver_to: `${order.addressLine}, ${order.city}`,
    eta_minutes: order.etaMinutes,
    minutes_left: status === "CANCELLED" ? null : Math.ceil((left / span) * order.etaMinutes),
    can_cancel: isCancellable(status),
    placed_at: order.placedAt.toISOString(),
    timeline,
    safety_receipt: order.safetyReceipt,
  };
}
export type OrderView = ReturnType<typeof orderView>;

async function findOrder(db: Db, userId: string, orderId?: string) {
  const [row] = await db
    .select({ order: orders, name: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.userId, userId), orderId ? eq(orders.id, orderId) : undefined))
    .orderBy(desc(orders.placedAt))
    .limit(1);
  if (!row) throw new DomainError("NOT_FOUND", orderId ? "You have no order with that id." : "You haven't ordered anything yet.");
  return row;
}

/** Without an id, tracks the latest order. */
export async function trackOrder(ctx: Ctx, userId: string, orderId?: string): Promise<OrderView> {
  const { order, name } = await findOrder(ctx.db, userId, orderId);
  return orderView(order, name, ctx.now());
}

export async function listOrders(ctx: Ctx, userId: string, limit = 20): Promise<OrderView[]> {
  const rows = await ctx.db
    .select({ order: orders, name: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(limit);
  return rows.map(({ order, name }) => orderView(order, name, ctx.now()));
}

export async function cancelOrder(ctx: Ctx, userId: string, orderId: string): Promise<OrderView> {
  const { order, name } = await findOrder(ctx.db, userId, orderId);
  const now = ctx.now();
  const status = statusAt(order, now);
  if (!isCancellable(status)) {
    throw new DomainError("NOT_CANCELLABLE", status === "CANCELLED" ? "This order was already cancelled." : `This order can't be cancelled: it is ${status.toLowerCase().replaceAll("_", " ")}.`, { status });
  }
  // The WHERE clause re-checks the deadline, so a cancel can't slip in after the food has left.
  const [updated] = await ctx.db
    .update(orders)
    .set({ cancelledAt: now })
    .where(and(eq(orders.id, order.id), eq(orders.userId, userId), isNull(orders.cancelledAt), gt(orders.outForDeliveryAt, now)))
    .returning();
  if (!updated) throw new DomainError("NOT_CANCELLABLE", "This order can't be cancelled any more.");
  return orderView(updated, name, now);
}
