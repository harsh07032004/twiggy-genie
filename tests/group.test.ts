import { afterAll, beforeAll, expect, it } from "vitest";
import { addToCart, viewCart } from "@/services/cart";
import { endGroup, groupOf, guestAdd, guestSearch, guestView, joinGroup, startGroup } from "@/services/group";
import { placeOrder, previewOrder } from "@/services/orders";
import { searchRestaurants } from "@/services/search";
import { testShop } from "./helpers";

let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => {
  shop = await testShop();
});
afterAll(() => shop.close());
const code = (code: string) => expect.objectContaining({ code });

it("protects everyone at the table, and lets only the host order", async () => {
  const host = await shop.user();
  const group = await startGroup(shop.ctx, host);
  expect((await startGroup(shop.ctx, host)).id).toBe(group.id);

  // D0003 contains gluten. It is fine until a guest with a gluten allergy joins.
  await addToCart(shop.ctx, host, { dish_id: "D0003" });
  const before = await previewOrder(shop.ctx, host);
  const { guest_token } = await joinGroup(shop.ctx, group.id, { name: "Riya", diet: "veg", allergens: ["wheat"] });
  expect((await viewCart(shop.ctx, host)).problems.join()).toContain("gluten");
  await expect(placeOrder(shop.ctx, host, before.confirmation_id)).rejects.toEqual(code("CONFIRMATION_STALE"));
  await expect(previewOrder(shop.ctx, host)).rejects.toEqual(code("CART_BLOCKED"));

  await addToCart(shop.ctx, host, { dish_id: "D0001", replace_cart: true });
  // D0002 is chicken: fine for the host, not for a vegetarian guest.
  await expect(guestAdd(shop.ctx, group.id, guest_token, { dish_id: "D0002", quantity: 1, replace_cart: false })).rejects.toEqual(code("DIET_BLOCKED"));
  const view = await guestAdd(shop.ctx, group.id, guest_token, { dish_id: "D0005", quantity: 2, replace_cart: false });
  expect(view.items.map((i) => i.dish_id)).toEqual(["D0001", "D0005"]);
  expect(JSON.stringify(view)).not.toContain("Test Street");
  expect((await groupOf(shop.ctx, host))!.guests[0]).toMatchObject({ name: "Riya", added: [{ dish_id: "D0005", quantity: 2 }] });

  const found = await guestSearch(shop.ctx, group.id, guest_token, { query: "dosa" });
  expect(found.restaurants.map((r) => r.restaurant_id)).toEqual(["R001"]);

  await placeOrder(shop.ctx, host, (await previewOrder(shop.ctx, host)).confirmation_id);
  await expect(guestView(shop.ctx, group.id, guest_token)).rejects.toEqual(code("NOT_FOUND"));

  // "The usual" now means what was just ordered.
  const usual = await searchRestaurants(shop.ctx, host, { query: "my usual please" });
  expect(new Set(usual.restaurants.flatMap((r) => r.dishes.map((d) => d.name.replace(/ \(.*/, ""))))).toEqual(new Set(["Mysore Masala Dosa", "Idli Sambar"]));
});

it("rejects strangers and ended groups", async () => {
  const host = await shop.user();
  const group = await startGroup(shop.ctx, host);
  await expect(guestView(shop.ctx, group.id, "wrong")).rejects.toEqual(code("UNAUTHENTICATED"));
  await endGroup(shop.ctx, host);
  await expect(joinGroup(shop.ctx, group.id, { name: "X", diet: "veg", allergens: [] })).rejects.toEqual(code("NOT_FOUND"));
});
