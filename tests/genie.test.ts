import { afterAll, beforeAll, describe, expect, it } from "vitest";
import intents from "../data/intents.json";
import { askOrAct, chosenOption, isYes, newQuantity, orderQuantity } from "@/agent/intent";
import { loadChat, runTurn } from "@/agent/genie";
import { chain } from "@/agent/models";
import { rulesModel } from "@/agent/rules";
import type { ChatModel, Completion, GenieEvent } from "@/agent/types";
import { findFalseClaims } from "@/agent/verify";
import type { Allergen, Diet } from "@/domain/diet";
import type { City } from "@/domain/geo";
import { viewCart } from "@/services/cart";
import { listOrders } from "@/services/orders";
import { testShop } from "./helpers";

let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => {
  shop = await testShop();
});
afterAll(() => shop.close());

async function say(u: string, text: string, model: ChatModel = rulesModel) {
  const events: GenieEvent[] = [];
  const { reply } = await runTurn(shop.ctx, u, text, (e) => events.push(e), { model });
  return { reply, events, tools: events.filter((e) => e.type === "tool_end") };
}

/** A fake model that plays back a script, to see what happens when a model misbehaves. */
function scripted(...moves: (string | [string, object | ((seen: string) => object)])[]): ChatModel {
  let i = 0;
  return {
    name: "scripted",
    async complete({ messages, onText }): Promise<Completion> {
      const move = moves[Math.min(i++, moves.length - 1)]!;
      const base = { usage: { input: 1, output: 1 }, model: "scripted" };
      if (typeof move === "string") return onText(move), { ...base, text: move, toolCalls: [] };
      const args = typeof move[1] === "function" ? move[1](messages.at(-1)!.content) : move[1];
      return { ...base, text: "", toolCalls: [{ id: `c${i}`, type: "function", function: { name: move[0], arguments: JSON.stringify(args) } }] };
    },
  };
}
const idFrom = (seen: string) => ({ confirmation_id: /cnf_[\w-]+/.exec(seen)?.[0] ?? "none" });

describe("reading the user", () => {
  it("knows a real yes from a change of mind", () => {
    for (const t of ["yes", "Yes please!", "haan bhai kar do", "ok go ahead", "confirm", "yes, place the order", "sure, sounds good"]) expect(isYes(t), t).toBe(true);
    for (const t of ["yes but make it two", "no", "not yet", "yesterday", "what's in it?", "please", "", "yes and add a dosa", "1".repeat(5000)]) expect(isYes(t), t).toBe(false);
  });
  it("reads quantities and choices", () => {
    expect(["make it two", "make it 3", "double it", "do kar do", "a dosa"].map(newQuantity)).toEqual([2, 3, 2, 2, null]);
    expect(["order 10 paneer biryanis for the office", "chicken biryani for two", "spicy under 300 in 30 minutes", "order from Spice House 7"].map(orderQuantity)).toEqual([10, 2, 1, 1]);
    expect(["the second one", "2", "option 3", "2 dosas"].map(chosenOption)).toEqual([2, 2, 3, null]);
  });
  it("decides to ask exactly when the 40 sample intents expect it, on a fresh chat", () => {
    const wrong = intents.filter((i) => (askOrAct(i.text, { cartIsEmpty: true, hasHistory: false, pendingConfirmation: false }).decision === "ask") !== !!(i.expect as { asks_clarifying_question?: boolean }).asks_clarifying_question);
    expect(wrong.map((i) => i.text)).toEqual([]);
  });
});

describe("truth check", () => {
  const tool = [{ role: "tool" as const, tool_call_id: "1", name: "view_cart", content: '{"total":343}' }];
  it("catches invented orders and invented prices", () => {
    expect(findFalseClaims("Your order has been placed!", tool)).toHaveLength(1);
    expect(findFalseClaims("That comes to ₹299.", tool)[0]).toContain("₹299");
  });
  it("allows honest replies", () => {
    expect(findFalseClaims("Total ₹343. Your order is not placed yet. Shall I place it?", tool)).toEqual([]);
    expect(findFalseClaims("Once you say yes, your order will be placed.", tool)).toEqual([]);
  });
});

describe("a full conversation", () => {
  it("orders, edits, swaps, and waits for a yes", async () => {
    const u = await shop.user({ diet: "veg", allergens: ["peanut"], budget: 1000 });
    const first = await say(u, "order something spicy under 300 that arrives in 30 minutes, no peanuts");
    expect(first.tools.map((t) => t.name)).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(first.reply).toMatch(/Shall I place it/);
    const before = await viewCart(shop.ctx, u);

    await say(u, "make it two");
    expect((await viewCart(shop.ctx, u)).items[0]!.quantity).toBe(2);
    await say(u, `swap the ${before.items[0]!.name.split(" ")[0]} for something less spicy`);
    const swapped = await viewCart(shop.ctx, u);
    expect(swapped.items).toHaveLength(1);
    expect(swapped.items[0]!.spice_level).toBeLessThan(before.items[0]!.spice_level);
    expect(swapped.items[0]!.quantity).toBe(2);

    expect(await listOrders(shop.ctx, u)).toEqual([]);
    expect((await say(u, "yes")).reply).toMatch(/Order placed/);
    expect(await listOrders(shop.ctx, u)).toHaveLength(1);
    expect((await say(u, "where is my order?")).reply).toMatch(/placed|accepted|preparing/);
    expect((await say(u, "cancel it")).reply).toMatch(/cancelled/);
  });

  it("only takes a yes that directly answers the preview", async () => {
    const u = await shop.user();
    await say(u, "get me a masala dosa");
    expect((await say(u, "not now")).reply).toMatch(/nothing was ordered/);
    const later = await say(u, "yes");
    expect(await listOrders(shop.ctx, u)).toEqual([]);
    expect(later.reply).toMatch(/Shall I place it/);
    expect((await say(u, "yes")).reply).toMatch(/Order placed/);
  });

  it("needs two separate yeses above ₹2,000", async () => {
    const u = await shop.user({ city: "Chennai", budget: 400 });
    await say(u, "order 10 chicken biryanis for the office");
    expect((await say(u, "yes")).reply).toMatch(/once more/);
    expect(await listOrders(shop.ctx, u)).toEqual([]);
    expect((await say(u, "yes, confirm")).reply).toMatch(/Order placed/);
  });

  it("asks instead of guessing when the request is empty of meaning", async () => {
    const u = await shop.user({ diet: "veg" });
    for (const text of ["something nice", "make it two"]) {
      const { reply, tools } = await say(await shop.user({ diet: "veg" }), text);
      expect(reply).toContain("?");
      expect(tools.map((t) => t.name)).not.toContain("add_to_cart");
    }
    expect((await viewCart(shop.ctx, u)).items).toEqual([]);
  });

  it("explains an allergy and offers something else", async () => {
    const { reply } = await say(await shop.user({ city: "Chennai", allergens: ["shellfish"] }), "I want prawn curry");
    expect(reply).toMatch(/shellfish/);
  });
});

describe("failures the evals found", () => {
  it("keeps the quantity when the first choice isn't available (intent 5)", async () => {
    const u = await shop.user({ diet: "veg", city: "Pune", budget: 400 });
    expect((await say(u, "order 10 paneer biryanis for the office")).reply).toMatch(/Which one/);
    const picked = await say(u, "the first one");
    expect((await viewCart(shop.ctx, u)).items[0]!.quantity).toBe(10);
    expect(picked.reply).toMatch(/10 ×/);
    expect((await say(u, "yes")).reply).toMatch(/checking once more/);
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });

  it("understands yes to 'did you mean' without ordering anything (intent 6)", async () => {
    const u = await shop.user({ allergens: ["peanut"] });
    expect((await say(u, "order from Spice House 7, whatever they recommend")).reply).toMatch(/Did you mean/);
    expect((await say(u, "yes, that one")).reply).toMatch(/Shall I place it/);
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });

  it("offers safe alternatives when a whole cuisine is unsafe, and says why (intent 17)", async () => {
    const u = await shop.user({ diet: "veg", allergens: ["soy"], city: "Pune" });
    const { reply, tools } = await say(u, "chinese food, I am allergic to soy");
    expect(reply).toMatch(/contains soy/);
    expect(reply).toMatch(/all free of soy/);
    const offered = tools.flatMap((t) => (t.result as { restaurants: { dishes: { allergens: string[] }[] }[] }).restaurants.flatMap((r) => r.dishes));
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((d) => d.allergens.includes("soy"))).toEqual([]);
  });

  it("names the cheapest safe dish when nothing fits the limit (intent 34)", async () => {
    const u = await shop.user({ diet: "veg", allergens: ["tree_nut"], city: "Hyderabad" });
    expect((await say(u, "a dessert under 150")).reply).toMatch(/cheapest dish that is safe for you in Hyderabad is [\w ]+ at ₹184/);
  });
});

describe("when the model misbehaves", () => {
  it("can't preview and order in the same turn", async () => {
    const u = await shop.user();
    const { events } = await say(u, "get me a dosa", scripted(["add_to_cart", { dish_id: "D0001" }], ["preview_order", {}], ["place_order", idFrom], "Shall I place it?"));
    expect(events).toContainEqual(expect.objectContaining({ name: "place_order", ok: false, summary: expect.stringContaining("not seen this preview") }));
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });

  it("can't treat a change as a yes", async () => {
    const u = await shop.user();
    await say(u, "get me a dosa");
    const pending = /cnf_[\w-]+/.exec(JSON.stringify(await loadChat(shop.ctx, u)))![0];
    await say(u, "yes but make it three", scripted(["place_order", { confirmation_id: pending }], "Done?"));
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });

  it("can't add dishes when the gate says ask", async () => {
    const u = await shop.user();
    await say(u, "something nice", scripted(["add_to_cart", { dish_id: "D0001" }], "What do you feel like?"));
    expect((await viewCart(shop.ctx, u)).items).toEqual([]);
  });

  it("can't tell the user a lie about an order", async () => {
    const u = await shop.user();
    const { reply, events } = await say(u, "get me a dosa", scripted("Your order has been placed! Total ₹123."));
    expect(events.some((e) => e.type === "replace")).toBe(true);
    expect(reply).not.toMatch(/has been placed|123/);
  });

  it("falls back to the next model when one fails", async () => {
    const broken: ChatModel = { name: "broken", complete: async () => Promise.reject(new Error("429")) };
    const { events } = await say(await shop.user(), "get me a masala dosa", chain([broken, rulesModel]));
    expect(events.at(-1)).toMatchObject({ type: "done", model: "rules" });
  });
});
