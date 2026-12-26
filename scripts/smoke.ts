/** Plays the contest's contract against a running server over real HTTP. Usage: npm run smoke -- https://your-site */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv[2] ?? "http://localhost:8787").replace(/\/$/, "");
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

const health = (await (await fetch(`${base}/api/health`)).json()) as { ok: boolean };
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

// The web app's own path: sign up, chat with Genie over a stream, and follow the order live.
let cookie = "";
async function web(path: string, body?: unknown, method = body ? "POST" : "GET") {
  const r = await fetch(`${base}${path}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), cookie }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.getSetCookie().find((c) => c.startsWith("twiggy_session="));
  if (set) cookie = set.split(";")[0]!;
  return r;
}
/** Reads server-sent events until `stop` says so, or for at most `ms`. */
async function events(r: Response, stop: (e: any) => boolean, ms = 40_000): Promise<any[]> {
  const seen: any[] = [];
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  const timer = setTimeout(() => void reader.cancel(), ms);
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const parts = (buffer += value).split("\n\n");
    buffer = parts.pop()!;
    const fresh = parts.filter((p) => p.startsWith("data: ")).map((p) => JSON.parse(p.slice(6)));
    seen.push(...fresh);
    if (fresh.some(stop)) break;
  }
  clearTimeout(timer);
  await reader.cancel().catch(() => {});
  return seen;
}
const chat = async (message: string) => events(await web("/api/chat", { message }), (e) => e.type === "done" || e.type === "error");
const login = { email: `smoke-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() };
const person = { name: "Smoke Test", diet: "veg", allergens: ["dairy"], budget: 400, address_line: "1 Test Road", city: "Bengaluru" };
check("the web app needs a login", (await web("/api/profile")).status === 401);
check("sign up", (await web("/api/auth/signup", { ...login, ...person })).ok);
check("a second account with the same email is refused", (await web("/api/auth/signup", { ...login, ...person })).status === 409);
check("wrong password is refused", (await web("/api/auth/login", { ...login, password: "wrong-password" })).status === 401);
check("log in", (await web("/api/auth/login", login)).ok);
const asked = await chat("a masala dosa please");
check("Genie streams tool calls and stops at the preview", asked.some((e) => e.type === "text") && asked.some((e) => e.name === "preview_order" && e.ok) && !asked.some((e) => e.name === "place_order"), asked.filter((e) => e.type !== "text"));
check("nothing is ordered before the yes", ((await (await web("/api/orders")).json()) as { orders: unknown[] }).orders.length === 0);
const yes = await chat("yes");
const order = yes.find((e) => e.type === "tool_end" && e.name === "place_order")?.result?.order;
check("yes places the order", !!order, yes.filter((e) => e.type !== "text"));
if (order) {
  const asked = Date.now();
  const updates = await events(await web(`/api/orders/${order.order_id}/stream`), (e) => e.order.status !== "PLACED");
  check("live tracking pushes the next status", updates.at(-1)?.order.status === "ACCEPTED", { statuses: updates.map((e) => e.order.status), seconds: (Date.now() - asked) / 1000 });
}
check("log out ends the session", (await web("/api/auth/logout", {})).ok && (await web("/api/profile")).status === 401);

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
