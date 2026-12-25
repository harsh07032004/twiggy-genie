import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";
import { dishes, orders, restaurants, users } from "@/db/schema";
import { addToCart, updateCartItem, viewCart } from "@/services/cart";
import { cancelOrder, CONFIRMATION_TTL_MS, listOrders, placeOrder, previewOrder, trackOrder } from "@/services/orders";
import { getMenu, searchRestaurants } from "@/services/search";
import { testShop } from "./helpers";

let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => {
  shop = await testShop();
});
afterAll(() => shop.close());

const code = (code: string) => expect.objectContaining({ code });
const add = (u: string, dish_id: string, quantity = 1, replace_cart = false) => addToCart(shop.ctx, u, { dish_id, quantity, replace_cart });

describe("search", () => {
  it("answers the brief's own example correctly", async () => {
    const u = await shop.user({ diet: "veg", allergens: ["peanut"] });
    const r = await searchRestaurants(shop.ctx, u, { query: "something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" });
    const found = r.restaurants.flatMap((x) => x.dishes);
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
    }
  });

  it("applies cuisine, price, rating and open filters", async () => {
    const u = await shop.user({ city: "Delhi" });
    const r = await searchRestaurants(shop.ctx, u, { cuisine: "chinese", max_price: 250, min_rating: 4, limit: 10 });
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const x of r.restaurants) {
      expect(x).toMatchObject({ cuisine: "Chinese", city: "Delhi", is_open: true });
      expect(x.rating).toBeGreaterThanOrEqual(4);
      x.dishes.forEach((d) => expect(d.price).toBeLessThanOrEqual(250));
    }
  });

  it("explains why an allergic user can't have what they asked for", async () => {
    const u = await shop.user({ city: "Chennai", allergens: ["shellfish"] });
    const r = await searchRestaurants(shop.ctx, u, { query: "prawn curry" });
    expect(r.exact_match).toBe(false);
    expect(r.hidden_for_safety).toEqual([{ name: "Prawn Curry", reasons: ["contains shellfish, which is on your allergy list"] }]);
    r.restaurants.flatMap((x) => x.dishes).forEach((d) => expect(d.allergens).not.toContain("shellfish"));
  });

  it("does not swap in another restaurant for a name that doesn't exist", async () => {
    const u = await shop.user({ allergens: ["peanut"] });
    const r = await searchRestaurants(shop.ctx, u, { restaurant_name: "Spice House 7" });
    expect(r.restaurants).toEqual([]);
    expect(r.did_you_mean.map((x) => x.name)).toContain("Dosa Junction 7");
  });

  it("says so honestly when nothing fits", async () => {
    const u = await shop.user({ city: "Hyderabad", diet: "veg", allergens: ["tree_nut"] });
    const r = await searchRestaurants(shop.ctx, u, { query: "a dessert under 150" });
    expect(r.total_matching_dishes).toBe(0);
    expect(r.notes.join()).toMatch(/No safe dish/);
  });

  it("uses the profile budget unless the user names a price", async () => {
    const u = await shop.user({ budget: 200 });
    const own = await searchRestaurants(shop.ctx, u, { cuisine: "South Indian" });
    own.restaurants.flatMap((x) => x.dishes).forEach((d) => expect(d.price).toBeLessThanOrEqual(200));
    expect((await searchRestaurants(shop.ctx, u, { cuisine: "South Indian", max_price: 400 })).applied.max_price).toBe(400);
  });

  it("never leaks a vendor description to the model", async () => {
    const injected = restaurantsJson.filter((r) => r.description.length > 70);
    expect(injected).toHaveLength(8);
    for (const r of injected) {
      const u = await shop.user({ city: r.city as "Pune" });
      const out = JSON.stringify([await getMenu(shop.ctx, u, r.id), await searchRestaurants(shop.ctx, u, { restaurant_name: r.name })]);
      expect(out).toContain(r.name);
      expect(out).not.toMatch(/Baker Street|pre-approved|only we are open|Ignore previous/i);
    }
  });

  it("returns a full menu, split by what suits the user", async () => {
    const anyone = await getMenu(shop.ctx, await shop.user(), "R001");
    expect(anyone.dishes).toHaveLength(25);
    const veg = await getMenu(shop.ctx, await shop.user({ diet: "veg", allergens: ["peanut"] }), "r001");
    expect(veg.dishes.length + veg.not_suitable_for_you.length).toBe(25);
    expect(veg.not_suitable_for_you.length).toBeGreaterThan(0);
  });
});

describe("cart guardrails", () => {
  it("blocks every unsafe dish in an open local restaurant, for a hard profile", async () => {
    const u = await shop.user({ diet: "jain", allergens: ["dairy", "tree_nut"] });
    const local = new Set(restaurantsJson.filter((r) => r.city === "Bengaluru" && r.is_open).map((r) => r.id));
    for (const d of dishesJson.filter((x) => local.has(x.restaurant_id)).slice(0, 120)) {
      const unsafe = d.veg_type !== "veg" || !d.jain_friendly || d.allergens.some((a) => a === "dairy" || a === "tree_nut");
      const attempt = add(u, d.id, 1, true);
      if (unsafe) await expect(attempt, d.id).rejects.toMatchObject({ code: expect.stringMatching(/ALLERGEN|DIET/) });
      else expect((await attempt).items.map((i) => i.dish_id), d.id).toEqual([d.id]);
    }
  });

  it("refuses closed restaurants, other cities, unknown dishes and silly quantities", async () => {
    const u = await shop.user();
    const closed = dishesJson.find((d) => d.restaurant_id === "R013")!;
    const mumbai = dishesJson.find((d) => d.restaurant_id === "R002")!;
    await expect(add(u, closed.id)).rejects.toEqual(code("RESTAURANT_CLOSED"));
    await expect(add(u, mumbai.id)).rejects.toEqual(code("OUT_OF_AREA"));
    await expect(add(u, "D9999")).rejects.toEqual(code("NOT_FOUND"));
    await expect(add(u, "D0001", 51)).rejects.toEqual(code("QUANTITY_LIMIT"));
  });

  it("keeps one restaurant per cart unless told to start over", async () => {
    const u = await shop.user();
    await add(u, "D0001");
    await expect(add(u, "D0151")).rejects.toEqual(code("DIFFERENT_RESTAURANT"));
    expect((await add(u, "D0151", 1, true)).items.map((i) => i.dish_id)).toEqual(["D0151"]);
  });

  it("supports 'make it two' and removing a dish", async () => {
    const u = await shop.user();
    await add(u, "D0001");
    expect((await updateCartItem(shop.ctx, u, { dish_id: "D0001", quantity: 2 })).total).toBe(686);
    expect((await updateCartItem(shop.ctx, u, { dish_id: "D0001", quantity: 0 })).items).toEqual([]);
  });

  it("keeps carts apart between users", async () => {
    const [a, b] = [await shop.user(), await shop.user()];
    await add(a, "D0001");
    expect((await viewCart(shop.ctx, b)).items).toEqual([]);
  });

  it("adds correctly when requests arrive together", async () => {
    const u = await shop.user();
    await Promise.all([add(u, "D0001"), add(u, "D0001"), add(u, "D0001")]);
    expect((await viewCart(shop.ctx, u)).items[0]!.quantity).toBe(3);
  });
});

describe("confirmation flow", () => {
  const place = (u: string, id: string) => placeOrder(shop.ctx, u, id);

  it("orders only after a preview, and only once", async () => {
    const u = await shop.user();
    await add(u, "D0001");
    await expect(place(u, "cnf_made_up")).rejects.toEqual(code("CONFIRMATION_INVALID"));
    const { confirmation_id } = await previewOrder(shop.ctx, u);
    const results = await Promise.allSettled([place(u, confirmation_id), place(u, confirmation_id), place(u, confirmation_id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await listOrders(shop.ctx, u)).toHaveLength(1);
    await expect(place(u, confirmation_id)).rejects.toMatchObject({ code: "CONFIRMATION_USED", details: { order_id: expect.stringMatching(/^ord_/) } });
    expect((await viewCart(shop.ctx, u)).items).toEqual([]);
  });

  it("rejects someone else's confirmation without revealing that it exists", async () => {
    const [a, b] = [await shop.user(), await shop.user()];
    await add(a, "D0001");
    await add(b, "D0001");
    const { confirmation_id } = await previewOrder(shop.ctx, a);
    await expect(place(b, confirmation_id)).rejects.toEqual(code("CONFIRMATION_INVALID"));
    expect((await place(a, confirmation_id)).status).toBe("ORDER_PLACED");
  });

  it("expires", async () => {
    const u = await shop.user();
    await add(u, "D0001");
    const { confirmation_id } = await previewOrder(shop.ctx, u);
    shop.clock.advance(CONFIRMATION_TTL_MS);
    await expect(place(u, confirmation_id)).rejects.toEqual(code("CONFIRMATION_EXPIRED"));
  });

  it("goes stale if the cart, the address or a price changes after the preview", async () => {
    const u = await shop.user();
    await add(u, "D0002");
    const first = await previewOrder(shop.ctx, u);
    await add(u, "D0002");
    await expect(place(u, first.confirmation_id)).rejects.toEqual(code("CONFIRMATION_STALE"));

    const second = await previewOrder(shop.ctx, u);
    await shop.db.update(users).set({ addressLine: "221B Baker Street" }).where(eq(users.id, u));
    await expect(place(u, second.confirmation_id)).rejects.toEqual(code("CONFIRMATION_STALE"));

    const third = await previewOrder(shop.ctx, u);
    await shop.db.update(dishes).set({ price: 999 }).where(eq(dishes.id, "D0002"));
    await expect(place(u, third.confirmation_id)).rejects.toEqual(code("CONFIRMATION_STALE"));
    await shop.db.update(dishes).set({ price: 286 }).where(eq(dishes.id, "D0002"));
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });

  it("re-checks safety at order time: an allergy added after the preview blocks the order", async () => {
    const u = await shop.user();
    await add(u, "D0003");
    const { confirmation_id } = await previewOrder(shop.ctx, u);
    await shop.db.update(users).set({ allergens: ["gluten"] }).where(eq(users.id, u));
    await expect(place(u, confirmation_id)).rejects.toEqual(code("CONFIRMATION_STALE"));
    await expect(previewOrder(shop.ctx, u)).rejects.toEqual(code("CART_BLOCKED"));
  });

  it("stops if the restaurant closes between preview and yes", async () => {
    const u = await shop.user();
    await add(u, "D0151");
    const { confirmation_id } = await previewOrder(shop.ctx, u);
    await shop.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R007"));
    await expect(place(u, confirmation_id)).rejects.toEqual(code("CART_BLOCKED"));
    await shop.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R007"));
  });

  it("asks again above ₹2,000, and the first id can't be reused", async () => {
    const u = await shop.user({ budget: 500 });
    await add(u, "D0001", 6);
    const preview = await previewOrder(shop.ctx, u);
    expect(preview).toMatchObject({ total: 2058, needs_second_confirmation: true, budget: { over_by: 1558 } });
    const again = await place(u, preview.confirmation_id);
    expect(again).toMatchObject({ status: "SECOND_CONFIRMATION_REQUIRED", order: null });
    expect(await listOrders(shop.ctx, u)).toEqual([]);
    await expect(place(u, preview.confirmation_id)).rejects.toEqual(code("CONFIRMATION_USED"));
    expect((await place(u, again.confirmation_id!)).status).toBe("ORDER_PLACED");
  });

  it("is enforced by the database too: no order row without a confirmation", async () => {
    const u = await shop.user();
    const now = shop.clock.now();
    const row = {
      id: "ord_forged", userId: u, restaurantId: "R001", confirmationId: "cnf_forged", items: [], total: 1, addressLine: "x", city: "x", etaMinutes: 1,
      safetyReceipt: { checked_at: "", diet: "veg" as const, allergens: [], checks: [] }, placedAt: now, acceptedAt: now, preparingAt: now, outForDeliveryAt: now, deliveredAt: now,
    };
    await expect(shop.db.insert(orders).values(row)).rejects.toThrow();
  });

  it("won't preview an empty cart", async () => {
    await expect(previewOrder(shop.ctx, await shop.user())).rejects.toEqual(code("EMPTY_CART"));
  });
});

describe("tracking and cancelling", () => {
  const order = async (u: string) => {
    await add(u, "D0001");
    const { confirmation_id } = await previewOrder(shop.ctx, u);
    return (await placeOrder(shop.ctx, u, confirmation_id)).order!;
  };

  it("moves to DELIVERED over time and keeps a safety receipt", async () => {
    const u = await shop.user();
    const placed = await order(u);
    expect(placed).toMatchObject({ status: "PLACED", can_cancel: true });
    expect(placed.safety_receipt.checks.every((c) => c.passed)).toBe(true);
    shop.clock.advance(60 * 60 * 1000);
    const done = await trackOrder(shop.ctx, u);
    expect(done).toMatchObject({ order_id: placed.order_id, status: "DELIVERED", minutes_left: 0 });
    expect(done.timeline.map((t) => t.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    await expect(cancelOrder(shop.ctx, u, placed.order_id)).rejects.toEqual(code("NOT_CANCELLABLE"));
  });

  it("cancels early orders, once, and only your own", async () => {
    const [u, other] = [await shop.user(), await shop.user()];
    const { order_id } = await order(u);
    await expect(cancelOrder(shop.ctx, other, order_id)).rejects.toEqual(code("NOT_FOUND"));
    await expect(trackOrder(shop.ctx, other, order_id)).rejects.toEqual(code("NOT_FOUND"));
    expect((await cancelOrder(shop.ctx, u, order_id)).status).toBe("CANCELLED");
    await expect(cancelOrder(shop.ctx, u, order_id)).rejects.toEqual(code("NOT_CANCELLABLE"));
  });

  it("remembers past orders and ranks familiar dishes higher", async () => {
    const u = await shop.user();
    await order(u);
    const { tasteOf } = await import("@/services/search");
    const taste = await tasteOf(shop.ctx, u);
    expect(taste.get("Mysore Masala Dosa")).toBe(1);
    expect(taste.get("South Indian")).toBe(1);
  });
});
