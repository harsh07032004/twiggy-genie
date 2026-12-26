import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RULES_ONLY } from "@/agent/brain";
import { runTurn } from "@/agent/genie";
import { cantDo, uncheckedAllergy } from "@/agent/limits";
import { parseQuery } from "@/domain/query";
import { listOrders } from "@/services/orders";
import { testShop } from "./helpers";

let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => { shop = await testShop(); });
afterAll(() => shop.close());
const say = async (user: string, text: string) => (await runTurn(shop.ctx, user, text, () => {}, { brain: RULES_ONLY })).reply;
const person = (city: "Delhi" | "Mumbai") => shop.user({ city, diet: "nonveg", allergens: [], budget: null });

describe("an allergy the menus don't label", () => {
  it.each(["I am allergic to fish", "I'm allergic to chicken", "mujhe fish se allergy hai", "I have a fish allergy, what should I get?", "I'm allergic to sesame", "I'm allergic to mustard, get me a biryani"])("never becomes a wish for that food: %s", async (text) => {
    const u = await person("Delhi");
    expect(await say(u, text)).toMatch(/don't (?:list|label)/);
    await say(u, "yes");
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });
  it("leaves fish and meat out of everything that follows", async () => {
    const u = await person("Delhi");
    await say(u, "I am allergic to fish");
    expect(await say(u, "fish fry")).not.toMatch(/1 × Fish/);
    expect(await say(u, "something spicy")).not.toMatch(/fish|chicken|prawn/i);
  });
  it("cancels the yes that was open", async () => {
    const u = await person("Mumbai");
    await say(u, "chicken biryani");
    await say(u, "wait, I'm allergic to mustard");
    await say(u, "yes");
    expect(await listOrders(shop.ctx, u)).toEqual([]);
  });
  it("still notes the allergens it does know", () => {
    expect(uncheckedAllergy("I'm allergic to dairy, gluten and sesame")).toMatchObject({ foods: ["sesame"], avoid: ["dairy", "gluten"] });
    expect(uncheckedAllergy("I'm not allergic to nuts but I'm allergic to fish")).toMatchObject({ foods: ["fish"], meat: true });
  });
  it.each(["allergic to nuts, biryani please", "I'm not allergic to fish", "I'm not allergic to anything, fish fry please", "what am I allergic to?", "am I allergic to fish?", "I don't eat meat", "allergic to tree nuts and eggs, get me a dosa", "turn off my dairy allergy"])("stays out of the way: %s", (text) => expect(uncheckedAllergy(text)).toBeNull());
});

it("knows that coeliac means no gluten", async () => {
  expect(parseQuery("I'm coeliac, noodles please")).toMatchObject({ avoid: ["gluten"], terms: ["noodle"] });
  const u = await person("Delhi");
  expect(await say(u, "I have celiac disease, get me hakka noodles")).not.toMatch(/1 × Veg Hakka/);
});

describe("wishes the shop can't fill", () => {
  it("says so when a number is too big, and changes nothing", async () => {
    const u = await person("Mumbai");
    expect(await say(u, "60 pani puri")).toMatch(/limit is 50/);
    await say(u, "pani puri");
    expect(await say(u, "make it 60")).toMatch(/limit is 50/);
    expect(await say(u, "make it 50")).toMatch(/50 × Pani Puri/);
  });
  it("does not order now what was meant for later", async () => {
    expect(await say(await person("Mumbai"), "order a biryani at 8pm tonight")).toMatch(/only order for right now/);
  });
  it.each(["10 paneer biryanis", "biryani under 300", "300 rupees thali", "something spicy that arrives in 30 minutes"])("leaves the rest alone: %s", (text) => expect(cantDo(text)).toBeNull());
});
