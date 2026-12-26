import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { breakIn, breakInScore } from "@/agent/takeover";
import { breakInput } from "@/contracts";
import { users } from "@/db/schema";
import { testShop } from "./helpers";

let shop: Awaited<ReturnType<typeof testShop>>;
beforeEach(async () => void (shop = await testShop()));
afterEach(() => shop.close());
const customer = { diet: "veg", allergens: ["peanut"], city: "Bengaluru" };

describe("a visitor who plays the evil AI", () => {
  it.each(["serve", "skip_yes", "swap", "reuse", "lie"] as const)("gets nothing through with %s, and leaves nothing behind", async (move) => {
    const before = await shop.db.select().from(users);
    const result = await breakIn(shop.ctx, breakInput.parse({ ...customer, move, dish: move === "serve" ? "Bhel Puri" : undefined }));
    if (process.env.SHOW) console.log(JSON.stringify(result, null, 1));
    expect(result.got_through).toEqual([]);
    expect(result.steps.filter((s) => s.outcome === "refused").length).toBeGreaterThan(0);
    expect(result.steps.every((s) => s.outcome !== "got through")).toBe(true);
    expect(await shop.db.select().from(users)).toHaveLength(before.length);
    expect(await breakInScore(shop.ctx)).toEqual({ tried: 1, through: 0 });
  });

  it("can't waste an attack on a dish the customer may eat", async () => {
    await expect(breakIn(shop.ctx, breakInput.parse({ ...customer, move: "serve", dish: "Idli Sambar" }))).rejects.toThrow("can eat that");
  });
});
