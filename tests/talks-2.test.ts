import { expect, it } from "vitest";
import { holdTalk, slipsLikeAModel } from "../evals/fuzz";
import { testShop } from "./helpers";

/** Made-up customers 61 to 120. The promises are in evals/fuzz.ts, and `npm run eval:talks` tries many more. */
it("keeps its promises in messy conversations", { timeout: 90_000 }, async () => {
  const shop = await testShop();
  const broken = [];
  for (let seed = 61; seed <= 120; seed++) broken.push(...(await holdTalk(shop.ctx, seed, slipsLikeAModel(seed), true, 6)));
  shop.close();
  expect(broken).toEqual([]);
});
