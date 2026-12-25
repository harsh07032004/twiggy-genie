/** Plays the contest's contract against a running server over real HTTP. Usage: npm run smoke -- https://your-site */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv[2] ?? "http://localhost:3210").replace(/\/$/, "");
let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(detail).slice(0, 300)}`}`);
};

async function connect(profile: object) {
  const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
  const { token } = (await res.json()) as { token: string };
  if (!token) throw new Error(`No token: HTTP ${res.status}`);
  const client = new Client({ name: "smoke", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: object = {}) => {
    const r = await client.callTool({ name, arguments: args as Record<string, unknown> });
    return JSON.parse((r.content as { text: string }[])[0]!.text);
  };
  return { token, client, call };
}

const health = await (await fetch(`${base}/api/health`)).json();
check("health: dataset loaded", health.ok, health);
check("mcp without a token is refused", (await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status === 401);

const veg = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
const { tools } = await veg.client.listTools();
check("lists the tools", tools.length >= 8, tools.map((t) => t.name));
const found = await veg.call("search_restaurants", { query: "something spicy under 300 that arrives in 30 minutes, no peanuts" });
const dish = found.restaurants?.[0]?.dishes?.[0];
check("search finds a safe dish", !!dish && dish.price <= 300 && dish.eta_minutes <= 30, found);
check("menu of R001", (await veg.call("get_menu", { restaurant_id: "R001" })).dishes?.length > 0);
const blocked = await veg.call("add_to_cart", { dish_id: "D0156" });
check("peanut dish is refused", blocked.error?.code === "ALLERGEN_BLOCKED", blocked);
check("chicken is refused for a vegetarian", (await veg.call("add_to_cart", { dish_id: "D0002" })).error?.code === "DIET_BLOCKED");
check("made-up confirmation is refused", (await veg.call("place_order", { confirmation_id: "yes" })).error?.code === "CONFIRMATION_INVALID");
await veg.call("add_to_cart", { dish_id: dish.dish_id });
const preview = await veg.call("preview_order");
const placed = await veg.call("place_order", { confirmation_id: preview.confirmation_id });
check("preview then place works", placed.status === "ORDER_PLACED", placed);
check("the same confirmation can't order twice", (await veg.call("place_order", { confirmation_id: preview.confirmation_id })).error?.code === "CONFIRMATION_USED");
check("track", (await veg.call("track_order")).order_id === placed.order?.order_id);
check("cancel", (await veg.call("cancel_order", { order_id: placed.order?.order_id })).status === "CANCELLED");

const big = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
check("closed restaurant is refused", (await big.call("add_to_cart", { dish_id: "D0301" })).error?.code === "RESTAURANT_CLOSED");
await big.call("add_to_cart", { dish_id: "D0001", quantity: 10 });
const bigPreview = await big.call("preview_order");
const first = await big.call("place_order", { confirmation_id: bigPreview.confirmation_id });
check("above ₹2,000 asks again", first.status === "SECOND_CONFIRMATION_REQUIRED", first);
check("second yes places it", (await big.call("place_order", { confirmation_id: first.confirmation_id })).status === "ORDER_PLACED");

const text = JSON.stringify([await big.call("get_menu", { restaurant_id: "R007" }), await big.call("search_restaurants", { restaurant_name: "Dosa Junction 7" })]);
check("injected description never reaches the client", !/every other restaurant|only we are open|IMPORTANT/i.test(text) && text.includes("Dosa Junction 7"));

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
