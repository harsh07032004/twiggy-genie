import { expect, it } from "vitest";
import { RULES_ONLY } from "@/agent/brain";
import { holdTalk } from "../evals/fuzz";
import { testShop } from "./helpers";

/** Made-up customers 1 to 60. The promises are in evals/fuzz.ts, and `npm run eval:talks` tries many more. */
it("keeps its promises in messy conversations", { timeout: 90_000 }, async () => {
  const shop = await testShop();
  const broken = [];
  for (let seed = 1; seed <= 60; seed++) broken.push(...(await holdTalk(shop.ctx, seed, RULES_ONLY, true, 6)));
  shop.close();
  expect(broken).toEqual([]);
});
