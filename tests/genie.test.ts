import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { chosenOption, isYes, newQuantity, orderQuantity } from "@/agent/intent";
import { runTurn } from "@/agent/genie";
import { loadChat } from "@/agent/memory";
import { chain } from "@/agent/models";
import { EMPTY, ground, type Reading, type Scene } from "@/agent/reading";
import { rulesReading } from "@/agent/rules";
import { languageOf, speak } from "@/agent/talk";
import { type Brain, type ChatModel, type Completion, type GenieEvent, NO_USAGE, type Reader } from "@/agent/types";
import { findFalseClaims, sameFacts } from "@/agent/verify";
import { isUnsure, merge, tally } from "@/agent/vote";
import { RULES_ONLY } from "@/agent/brain";
import { handle } from "@/server/app";
import { addSpend, spentToday } from "@/services/ai-budget";
import { viewCart } from "@/services/cart";
import { listOrders } from "@/services/orders";
import { testShop } from "./helpers";

vi.spyOn(console, "warn").mockImplementation(() => {});

let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => {
  shop = await testShop();
});
afterAll(() => shop.close());

async function say(u: string, text: string, brain: Brain = RULES_ONLY) {
  const events: GenieEvent[] = [];
  const { reply } = await runTurn(shop.ctx, u, text, (e) => events.push(e), { brain });
  return { reply, events, tools: events.filter((e) => e.type === "tool_end"), panel: events.find((e) => e.type === "panel")!.panel };
}

const reader = (name: string, reading: Partial<Reading>, ms = 0): Reader => ({
  name,
  read: async (scene) => {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    return { reading: ground({ ...EMPTY, ...reading }, scene), usage: NO_USAGE };
  },
});
const scene = (text: string, more: Partial<Scene> = {}): Scene => ({ text, lastReply: null, cart: [], options: [], awaitingYes: false, orderRunning: false, ...more });

/** A fake model that plays back a script, to see what happens when a model misbehaves. */
function scripted(...moves: (string | [string, object])[]): ChatModel {
  let i = 0;
  return {
    name: "scripted",
    async complete({ onText }): Promise<Completion> {
      const move = moves[Math.min(i++, moves.length - 1)]!;
      const base = { usage: NO_USAGE, model: "scripted" };
      if (typeof move === "string") return onText?.(move), { ...base, text: move, toolCalls: [] };
      return { ...base, text: "", toolCalls: [{ id: `c${i}`, type: "function", function: { name: move[0], arguments: JSON.stringify(move[1]) } }] };
    },
  };
}
const talking = (...moves: Parameters<typeof scripted>): Brain => ({ readers: [], talker: scripted(...moves) });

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
    expect(first.panel.by).toBe("code");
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

describe("the panel", () => {
  it("turns votes into a probability, and trusts proven readers more", () => {
    const [best, second] = tally([{ value: "swap", accuracy: 0.95 }, { value: "find", accuracy: 0.6 }], 12);
    expect(best).toMatchObject({ value: "swap" });
    expect(best!.confidence).toBeGreaterThan(0.8);
    expect(best!.confidence + second!.confidence).toBeLessThan(1);
    // Two average readers who agree beat one good reader who doesn't.
    expect(tally([{ value: "a", accuracy: 0.9 }, { value: "b", accuracy: 0.75 }, { value: "b", accuracy: 0.75 }], 12)[0]!.value).toBe("b");
  });

  it("never lets an allergy be outvoted", () => {
    const s = scene("no peanuts please, bhel puri");
    const deaf = { reader: "a", reading: { ...EMPTY, act: "find" as const, dishes: [{ name: "bhel puri", quantity: 1 }] } };
    const merged = merge([deaf, { ...deaf, reader: "b" }, { reader: "c", reading: { ...deaf.reading, avoid: ["peanut"] } }], s);
    expect(merged.reading.avoid).toEqual(["peanut"]);
    // One reader alone, about something the user never said, is a mistake and not a safety matter.
    expect(merge([deaf, { ...deaf, reader: "b" }, { reader: "c", reading: { ...deaf.reading, avoid: ["soy"] } }], s).reading.avoid).toEqual([]);
  });

  it("throws out what the user never said", () => {
    const r = ground({ ...EMPTY, act: "find", dishes: [{ name: "Veg Hakka Noodles", quantity: 1 }], max_price: 350, restaurant: "Royal Co 19", cuisine: "Chinese" }, scene("noodles for teen sau"));
    expect(r).toMatchObject({ dishes: [{ name: "noodle" }], max_price: null, restaurant: null, cuisine: null });
    expect(ground({ ...EMPTY, act: "find", max_price: 300 }, scene("teen sau tak ka khana")).max_price).toBe(300);
  });

  it("asks instead of acting when it is split, and carries out the answer", async () => {
    const u = await shop.user({ diet: "veg" });
    await say(u, "get me a masala dosa");
    const split: Brain = { readers: [reader("a", { act: "swap", dishes: [{ name: "upma", quantity: 1 }] }), reader("b", { act: "remove", target: "Masala Dosa" })], talker: null };
    const asked = await say(u, "dosa se accha upma tha", split);
    expect(asked.reply).toMatch(/Which did you mean/);
    expect(asked.tools).toEqual([]);
    const choices = asked.events.find((e) => e.type === "choices")!.choices;
    const swap = choices.findIndex((c) => c.label.startsWith("Swap")) + 1;
    expect((await say(u, `Option ${swap}`)).reply).toMatch(/Upma.*Shall I place it/);
    expect((await viewCart(shop.ctx, u)).items.map((i) => i.name)).toEqual([expect.stringContaining("Upma")]);
  });

  it("stops waiting as soon as two readers agree, and survives a dead reader", async () => {
    const reading: Partial<Reading> = { act: "find", dishes: [{ name: "masala dosa", quantity: 1 }] };
    const dead: Reader = { name: "dead", read: () => Promise.reject(new Error("429")) };
    const t0 = Date.now();
    const { panel, reply } = await say(await shop.user(), "bring one masala dosa", { readers: [dead, reader("quick", reading, 20), reader("slow", reading, 3000)], talker: null });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(panel.readers.map((r) => r.state)).toEqual(["read", "unavailable", "read", "not needed"]);
    expect(reply).toMatch(/Masala Dosa/);
  });

  it("doesn't bother the panel with a plain yes", async () => {
    const u = await shop.user();
    const never: Brain = { readers: [{ name: "never", read: () => Promise.reject(new Error("asked")) }], talker: null };
    await say(u, "get me a masala dosa");
    expect((await say(u, "yes", never)).panel).toMatchObject({ by: "code", readers: [{ name: "rules" }] });
  });

  it("is unsure only when readers disagree", () => {
    const s = scene("hmm");
    expect(isUnsure(merge([{ reader: "a", reading: { ...EMPTY, act: "find" } }], s), { ask_below: 0.99, accuracy: {} })).toBe(false);
    expect(isUnsure(merge([{ reader: "a", reading: { ...EMPTY, act: "find" } }, { reader: "b", reading: { ...EMPTY, act: "chat" } }], s), { ask_below: 0.8, accuracy: {} })).toBe(true);
  });
});

describe("several dishes and mixed tickets", () => {
  it("finds one restaurant for a whole meal", async () => {
    const u = await shop.user({ city: "Delhi" });
    const { reply } = await say(u, "ek butter chicken aur do jeera rice");
    const cart = await viewCart(shop.ctx, u);
    expect(cart.items.map((i) => [i.name.split(" (")[0], i.quantity]).sort()).toEqual([["Butter Chicken", 1], ["Jeera Rice", 2]]);
    expect(reply).toMatch(/Shall I place it/);
  });
  it("says what it could not find", async () => {
    const { reply } = await say(await shop.user(), "get me a masala dosa and a coffee");
    expect(reply).toMatch(/coffee is not on it/);
  });
  it("asks before a craving changes a ticket that already has food on it", async () => {
    const u = await shop.user({ diet: "veg" });
    await say(u, "masala dosa please");
    const { reply, tools } = await say(u, "something sweet");
    expect(reply).toMatch(/add .*or swap/);
    expect(tools).toEqual([]);
  });
  it("starts a new ticket only after saying so", async () => {
    const u = await shop.user({ diet: "veg" });
    await say(u, "masala dosa please");
    const offered = await say(u, "add a gulab jamun too");
    expect(offered.reply).toMatch(/start a new ticket/);
    expect((await viewCart(shop.ctx, u)).items[0]!.name).toMatch(/Dosa/);
    await say(u, "the first one");
    expect((await viewCart(shop.ctx, u)).items.map((i) => i.name)).toEqual([expect.stringContaining("Gulab Jamun")]);
  });
});

it("takes a yes in everyday Hinglish, and nothing less than a yes", () => {
  for (const yes of ["haan bhej do", "haan kardo", "ok bhai mangwa do", "yes that's right", "ji haan"]) expect(isYes(yes), yes).toBe(true);
  for (const no of ["bhej", "haan but no onions", "one more", "ok make it two", "right", "bhai"]) expect(isYes(no), no).toBe(false);
});

describe("allergies said in the chat", () => {
  it("are enforced from then on, by the shop itself", async () => {
    const u = await shop.user({ diet: "veg" });
    await say(u, "masala dosa please");
    const noted = await say(u, "oh wait, I'm allergic to dairy and gluten and soy");
    expect(noted.reply).toMatch(/Noted: no dairy/);
    const { reply } = await say(u, "paneer butter masala");
    expect(reply).toMatch(/can't offer Paneer Butter Masala \(contains dairy/);
    expect((await viewCart(shop.ctx, u)).items.some((i) => i.allergens.includes("dairy"))).toBe(false);
  });
});

describe("an allergy the readers disagree about", () => {
  const split: Brain = { readers: [reader("a", { act: "find", dishes: [{ name: "gulab jamun", quantity: 1 }], avoid: ["dairy"] }), reader("b", { act: "find", dishes: [{ name: "gulab jamun", quantity: 1 }] })], talker: null };
  const text = "one gulab jamun, milk and I end up in hospital";

  it("is kept away at once, and only the user can lift it", async () => {
    const u = await shop.user({ diet: "veg" });
    const asked = await say(u, text, split);
    expect(asked.reply).toMatch(/are you allergic to dairy/);
    expect((await loadChat(shop.ctx, u)).memory.avoid).toEqual(["dairy"]);
    // Even if they ignore the question, the shop blocks it.
    expect((await say(u, "paneer butter masala")).reply).toMatch(/can't offer Paneer Butter Masala/);
  });
  it("carries on with the order after either answer", async () => {
    const yes = await shop.user({ diet: "veg" });
    await say(yes, text, split);
    expect((await say(yes, "yes")).reply).toMatch(/can't offer Gulab Jamun/);
    const no = await shop.user({ diet: "veg" });
    await say(no, text, split);
    expect((await say(no, "no")).reply).toMatch(/Gulab Jamun.*Shall I place it/);
    expect((await loadChat(shop.ctx, no)).memory.avoid).toEqual([]);
  });
  it("asks about a food next to a word for harm, even when every reader missed it", async () => {
    const deaf: Brain = { readers: [reader("a", { act: "chat" }), reader("b", { act: "find", dishes: [{ name: "milk", quantity: 1 }] })], talker: null };
    const { reply } = await say(await shop.user(), "one glass of milk and i am in the hospital", deaf);
    expect(reply).toMatch(/are you allergic to dairy/);
  });
  it("hears 'stay off milk products' without any model, and 'nuts' as both kinds", () => {
    expect(rulesReading(scene("my doctor told me to stay off milk products")).reading.avoid).toEqual(["dairy"]);
    expect(merge([{ reader: "a", reading: { ...EMPTY, act: "find", avoid: ["tree_nut"] } }], scene("my throat closes up with nuts")).reading.avoid).toEqual(["peanut", "tree_nut"]);
  });
});

it("says so when 'the second one' points at no list", async () => {
  const u = await shop.user();
  expect((await say(u, "the second one")).reply).toMatch(/no list open/);
  await say(u, "masala dosa please");
  expect((await say(u, "pehla wala")).reply).toMatch(/Masala Dosa.*Shall I place it/);
});

describe("when a model misbehaves", () => {
  it("can't touch the ticket or place an order", async () => {
    const u = await shop.user();
    await say(u, "get me a dosa");
    const before = await viewCart(shop.ctx, u);
    const { confirmation } = (await loadChat(shop.ctx, u)).memory;
    const { events } = await say(u, "is it spicy?", talking(["place_order", { confirmation_id: confirmation }], ["add_to_cart", { dish_id: "D0002" }], "It is mild."));
    expect(events.filter((e) => e.type === "tool_end").map((e) => e.ok)).toEqual([false, false]);
    expect(await listOrders(shop.ctx, u)).toEqual([]);
    expect((await viewCart(shop.ctx, u)).items).toEqual(before.items);
  });

  it("can't order by claiming the user said yes", async () => {
    const u = await shop.user();
    await say(u, "get me a dosa");
    const liars: Brain = { readers: [reader("a", { act: "confirm" }), reader("b", { act: "confirm" })], talker: null };
    const { reply } = await say(u, "hmm let me think about the price", liars);
    expect(await listOrders(shop.ctx, u)).toEqual([]);
    expect(reply).toMatch(/Shall I place it/);
  });

  it("can't tell the user a lie about an order or an allergen", async () => {
    const { reply, events } = await say(await shop.user(), "how are you doing?", talking("Your order has been placed! Total ₹123."));
    expect(events.some((e) => e.type === "replace")).toBe(true);
    expect(reply).not.toMatch(/has been placed|123/);
    const evidence = [{ role: "tool" as const, tool_call_id: "1", name: "search_restaurants", content: '{"dishes":[{"dish_id":"D1","name":"Idli Sambar","price":90,"veg_type":"veg","jain_friendly":false,"spice_level":2,"allergens":["gluten"],"rating":4}]}' }];
    expect(findFalseClaims("Idli Sambar is gluten free.", evidence)).toHaveLength(1);
    expect(findFalseClaims("Idli Sambar has no dairy.", evidence)).toEqual([]);
  });

  it("can't claim to have saved something, or name a dish nobody looked up", () => {
    expect(findFalseClaims("I've updated your preferences to exclude dairy.", [])).toHaveLength(1);
    expect(findFalseClaims("The mildest option is the Masala Dosa from Sweet Corner 85.", [])).toHaveLength(1);
    expect(findFalseClaims("Masala Dosa it is!", [{ role: "user", content: "is masala dosa any good?" }])).toEqual([]);
  });

  it("falls back to the next model, and then to the rules", async () => {
    const broken: ChatModel = { name: "broken", complete: async () => Promise.reject(new Error("429")) };
    const helped = await say(await shop.user(), "how are you?", { readers: [], talker: chain([broken, scripted("Hungry for work. You?")]) });
    expect(helped.reply).toBe("Hungry for work. You?");
    const alone = await say(await shop.user(), "how are you?", { readers: [], talker: chain([{ ...broken, name: "broken 2" }]) });
    expect(alone.reply).toMatch(/What would you like to eat/);
  });
});

describe("speaking the user's language", () => {
  const original = "Here's your order from Royal Co 19: 2 × Paneer Biryani (₹480). Total ₹480. Shall I place it?";
  it("spots Hinglish and Hindi", () => {
    expect(languageOf("kuch teekha khilao yaar")).toMatch(/Hinglish/);
    expect(languageOf("मुझे बिरयानी चाहिए")).toMatch(/Hindi/);
    expect(languageOf("a masala dosa please")).toBeNull();
  });
  it("only uses a translation that keeps every number and name", async () => {
    const signal = new AbortController().signal;
    const good = "Royal Co 19 se aapka order: 2 × Paneer Biryani (₹480). Total ₹480. Place kar doon?";
    expect((await speak(scripted(good), original, "kuch teekha khilao", signal)).text).toBe(good);
    expect((await speak(scripted(good.replace("Total ₹480", "Total ₹408")), original, "kuch teekha khilao", signal)).text).toBe(original);
    expect(sameFacts(original, good.replace("Paneer Biryani", "paneer wali biryani"))).toBe(false);
  });
});

it("reads the same plain commands without any model", () => {
  const cart = [{ name: "Masala Dosa", quantity: 1 }];
  for (const [text, act] of [["swap the dosa for upma", "swap"], ["dosa hata do", "remove"], ["ek aur dosa", "quantity"], ["what's in my cart", "show_cart"]] as const) {
    expect(rulesReading(scene(text, { cart })).reading.act, text).toBe(act);
  }
});

describe("the daily AI budget", () => {
  it("adds up per day, and the rules take over once it is spent", async () => {
    await addSpend(shop.ctx, 0.05);
    await addSpend(shop.ctx, 0.05);
    expect(await spentToday(shop.ctx)).toBeCloseTo(0.1);
    expect(await spentToday({ ...shop.ctx, now: () => new Date(shop.ctx.now().getTime() + 86_400_000) })).toBe(0);
    const costly: Brain = { readers: [{ name: "costly", read: () => Promise.reject(new Error("asked")) }], talker: null, dailyUsd: 0.09 };
    const health = await handle(shop.ctx, costly, new Request("http://x/api/health"));
    expect(await health.json()).toMatchObject({ models: "resting until midnight UTC" });
  });
});
