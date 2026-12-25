import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evalProfileInput } from "@/contracts";
import { handleMcp } from "@/mcp/http";
import { createEvalUser, issueToken, signUp, userForToken } from "@/services/auth";
import { testShop } from "./helpers";

/** The official MCP client talking to our real HTTP handler: same bytes as production, minus the network. */
let shop: Awaited<ReturnType<typeof testShop>>;
beforeAll(async () => {
  shop = await testShop();
});
afterAll(() => shop.close());

async function connect(profile: object) {
  const { token } = await createEvalUser(shop.ctx, evalProfileInput.parse(profile));
  return connectWith(token);
}
async function connectWith(token: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://test.local/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: (url, init) => handleMcp(shop.ctx, new Request(url, init)),
    }),
  );
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const r = await client.callTool({ name, arguments: args });
      const text = JSON.parse((r.content as { text: string }[])[0]!.text);
      if (!r.isError) expect(r.structuredContent).toEqual(text);
      return { isError: !!r.isError, data: text };
    },
  };
}

describe("MCP server", () => {
  it("exposes the 8 contract tools, with typed input and output", async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) expect(names).toContain(n);
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe("object");
      expect(Object.keys(t.outputSchema?.properties ?? {}).length, t.name).toBeGreaterThan(0);
      expect(t.description!.length, t.name).toBeGreaterThan(20);
    }
  });

  it("rejects missing, wrong and browser-session tokens", async () => {
    const post = (headers: Record<string, string>) => handleMcp(shop.ctx, new Request("http://test.local/mcp", { method: "POST", headers, body: "{}" }));
    expect((await post({})).status).toBe(401);
    expect((await post({ Authorization: "Bearer twg_mcp_nope" })).status).toBe(401);
    const session = await issueToken(shop.ctx, await shop.user(), "session", "web");
    const res = await post({ Authorization: `Bearer ${session.token}` });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("stops accepting a token once it expires", async () => {
    const { token } = await issueToken(shop.ctx, await shop.user(), "mcp", "t");
    expect(await userForToken(shop.ctx, token, "mcp")).not.toBeNull();
    const later = { ...shop.ctx, now: () => new Date(shop.clock.time + 61 * 86_400_000) };
    expect(await userForToken(later, token, "mcp")).toBeNull();
  });

  it("runs a whole order: search, add, change, preview, place, track, cancel", async () => {
    const { call } = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const found = await call("search_restaurants", { query: "spicy", max_price: 300, max_eta_minutes: 30 });
    const dish = found.data.restaurants[0].dishes[0];
    expect((await call("add_to_cart", { dish_id: dish.dish_id })).data.total).toBe(dish.price);
    expect((await call("update_cart_item", { dish_id: dish.dish_id, quantity: 2 })).data.total).toBe(dish.price * 2);
    const preview = await call("preview_order");
    expect((await call("view_cart")).data.items).toHaveLength(1);
    const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.data).toMatchObject({ status: "ORDER_PLACED", order: { status: "PLACED", total: dish.price * 2 } });
    expect((await call("track_order")).data.order_id).toBe(placed.data.order.order_id);
    expect((await call("cancel_order", { order_id: placed.data.order.order_id })).data.status).toBe("CANCELLED");
  });

  it("returns readable errors for allergy, missing confirmation and bad input", async () => {
    const { call } = await connect({ allergens: ["gluten"] });
    expect(await call("add_to_cart", { dish_id: "D0003" })).toMatchObject({ isError: true, data: { error: { code: "ALLERGEN_BLOCKED", message: expect.stringContaining("gluten") } } });
    expect(await call("place_order", { confirmation_id: "please" })).toMatchObject({ isError: true, data: { error: { code: "CONFIRMATION_INVALID" } } });
  });

  it("asks twice above ₹2,000", async () => {
    const { call } = await connect({ budget: 500 });
    await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
    const { data: preview } = await call("preview_order");
    const { data: first } = await call("place_order", { confirmation_id: preview.confirmation_id });
    expect(first.status).toBe("SECOND_CONFIRMATION_REQUIRED");
    expect((await call("place_order", { confirmation_id: first.confirmation_id })).data.status).toBe("ORDER_PLACED");
  });

  it("gives every eval token its own user", async () => {
    const [a, b] = [await connect({}), await connect({})];
    await a.call("add_to_cart", { dish_id: "D0001" });
    expect((await b.call("view_cart")).data.items).toEqual([]);
  });
});

describe("eval token contract", () => {
  it("accepts every diet in the contract, with or without optional fields", async () => {
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
      const { user } = await createEvalUser(shop.ctx, evalProfileInput.parse({ diet, allergens: ["tree_nut"], city: "Pune", budget: 500 }));
      expect(user).toMatchObject({ diet, allergens: ["tree_nut"], city: "Pune", budget: 500 });
    }
    expect(evalProfileInput.parse({ diet: "veg", allergens: null, budget: null })).toEqual({ diet: "veg", allergens: [], city: "Bengaluru", budget: null });
  });
});

describe("accounts", () => {
  const account = { email: "a@b.co", password: "correct horse", name: "A", diet: "veg", allergens: ["nuts"], budget: 400, address_line: "1 MG Road", city: "bangalore" };
  it("signs up, logs in, rejects wrong passwords and slows down guessing", async () => {
    const { logIn } = await import("@/services/auth");
    const user = await signUp(shop.ctx, account);
    expect(user).toMatchObject({ city: "Bengaluru", allergens: ["peanut", "tree_nut"] });
    expect(user.passwordHash).not.toContain("correct");
    await expect(signUp(shop.ctx, account)).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
    expect((await logIn(shop.ctx, account)).id).toBe(user.id);
    for (let i = 0; i < 10; i++) await expect(logIn(shop.ctx, { ...account, password: "guess" })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(logIn(shop.ctx, account)).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
