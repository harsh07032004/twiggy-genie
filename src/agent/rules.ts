import { parseQuery } from "@/domain/query";
import type { CartView } from "@/services/cart";
import type { OrderView, placeOrder, previewOrder } from "@/services/orders";
import { CHEAPEST, type searchRestaurants } from "@/services/search";
import { chosenOption, isNo, isYes, newQuantity, orderQuantity, wantsCancel } from "./intent";
import type { ChatMessage, ChatModel, Completion } from "./types";

/**
 * RULE-BASED PLANNER
 *
 * Plays the same role as a language model (messages and tools in, tool calls or text out), using only
 * rules. It is the last link of the model chain, and the baseline our evals compare the models with.
 * It goes through the same tools and the same guards, so it can't do anything a model couldn't.
 */
type Search = Awaited<ReturnType<typeof searchRestaurants>>;
type Preview = Awaited<ReturnType<typeof previewOrder>>;
type Placed = Awaited<ReturnType<typeof placeOrder>>;
type Failure = { error: { code: string; message: string } };
type Result = { name: string; data: unknown; error: Failure["error"] | null };

type Move = { say: string } | { call: string; args?: Record<string, unknown> };

const read = (m: ChatMessage & { role: "tool" }): Result => {
  const data = JSON.parse(m.content) as Partial<Failure>;
  return { name: m.name, data, error: data.error ?? null };
};
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const optionsFrom = (s: Search) => s.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name }))).slice(0, 4);
const list = (s: Search) => optionsFrom(s).map((d, i) => `${i + 1}. ${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min`).join("\n");

function describePreview(p: Preview): string {
  const items = p.items.map((i) => `${i.quantity} × ${i.name} (${rupees(i.line_total)})`).join(", ");
  const warnings = p.warnings.length ? ` ${p.warnings.join(" ")}` : "";
  return `Here's your order from ${p.restaurant.name}: ${items}. Total ${rupees(p.total)}, arriving in about ${p.eta_minutes} minutes at ${p.deliver_to}.${warnings} Shall I place it? Say yes to confirm.`;
}

const ASKS_CART = /\b(?:what'?s|what is|show|see|view)\b.*\b(?:cart|ticket|basket)\b/i;

/** Agreement to a suggestion. Never used for placing an order, which needs the stricter isYes. */
const AGREES = /^\s*(?:yes|yeah|yep|haan|sure|ok(?:ay)?)\b/i;

function requestBehindLastSearch(messages: readonly ChatMessage[], before: number): string {
  const search = messages.findLastIndex((m, i) => i < before && m.role === "tool" && m.name === "search_restaurants");
  return messages.findLast((m, i) => i < search && m.role === "user")?.content ?? "";
}

export function plan(messages: readonly ChatMessage[]): Move {
  const turnStart = messages.findLastIndex((m) => m.role === "user");
  const text = messages[turnStart]!.content;
  const results = messages.slice(turnStart).filter((m) => m.role === "tool").map(read);
  const earlier = messages.slice(0, turnStart).filter((m) => m.role === "tool").map(read);
  const previousTurn = messages.slice(messages.findLastIndex((m, i) => i < turnStart && m.role === "user"), turnStart).filter((m) => m.role === "tool").map(read);
  const last = results.at(-1);
  const done = (name: string) => results.find((r) => r.name === name && !r.error)?.data;

  if (last?.error) {
    if (last.error.code === "DIFFERENT_RESTAURANT") return { say: `${last.error.message.split(" Ask the user")[0]} Shall I start a new cart?` };
    return { say: last.error.message };
  }
  if (last?.name === "preview_order") return { say: describePreview(last.data as Preview) };
  if (last?.name === "place_order") {
    const placed = last.data as Placed;
    return { say: placed.order ? `${placed.message} You can follow it here or ask me where it is.` : `₹${placed.message.match(/₹(\d+)/)?.[1]} is a big order, so I'm checking once more: do you want me to place it?` };
  }
  if (last?.name === "track_order") {
    const o = last.data as OrderView;
    if (wantsCancel(text) && o.can_cancel) return { call: "cancel_order", args: { order_id: o.order_id } };
    const status = o.status.toLowerCase().replaceAll("_", " ");
    return { say: `Your order from ${o.restaurant.name} is ${status}${o.minutes_left ? `, about ${o.minutes_left} minutes to go` : ""}.${wantsCancel(text) ? " It can't be cancelled any more." : ""}` };
  }
  if (last?.name === "cancel_order") return { say: `Done, your order from ${(last.data as OrderView).restaurant.name} is cancelled.` };

  const preview = previousTurn.findLast((r) => (r.name === "preview_order" || r.name === "place_order") && !r.error)?.data as Preview | Placed | undefined;
  if (isYes(text) && preview?.confirmation_id && !results.length) return { call: "place_order", args: { confirmation_id: preview.confirmation_id } };
  const wasOffered = previousTurn.at(-1)?.name === "search_restaurants";
  if (!results.length && ((isYes(text) && !wasOffered) || /\b(preview|review|check ?out|that'?s all|bas itna)\b/i.test(text))) return { call: "preview_order" };
  if (isNo(text) && !results.length) return { say: "No problem, nothing was ordered. Your cart is still here if you want to change something." };
  if (wantsCancel(text) || /\b(where|track|status|kahan|kaha)\b.*\b(order|food|khana)\b|\btrack\b/i.test(text)) return { call: "track_order" };

  if (last?.name === "view_cart" && ASKS_CART.test(text)) {
    const cart = last.data as CartView;
    return { say: cart.items.length ? `You have ${cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} from ${cart.restaurant!.name}. Total ${rupees(cart.total)}.` : "Your cart is empty. What would you like to eat?" };
  }
  if (!results.length && ASKS_CART.test(text)) return { call: "view_cart" };

  // Changes to the cart: "make it two", "swap the paneer for something less spicy", "remove the dosa".
  const quantity = newQuantity(text);
  const swap = /\b(?:swap|replace|change)\b\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)/i.exec(text);
  const remove = /\b(?:remove|delete|hatao|hata do)\b\s+(?:the\s+)?(.+)/i.exec(text);
  if ((quantity !== null || swap || remove) && !done("search_restaurants")) {
    const cart = done("view_cart") as CartView | undefined;
    if (!cart) return { call: "view_cart" };
    if (!cart.items.length) return { say: "Your cart is empty, so I'm not sure what to change. What would you like to eat?" };
    if (done("update_cart_item")) return (done("update_cart_item") as CartView).items.length ? { call: "preview_order" } : { say: "Removed. Your cart is empty now." };
    const target = (words: string) => cart.items.find((i) => parseQuery(words).terms.some((t) => i.name.toLowerCase().includes(t))) ?? cart.items.at(-1)!;
    if (quantity !== null) return { call: "update_cart_item", args: { dish_id: cart.items.at(-1)!.dish_id, quantity } };
    if (remove) return { call: "update_cart_item", args: { dish_id: target(remove[1]!).dish_id, quantity: 0 } };
    const old = target(swap![1]!);
    const milder = /less spicy|mild|kam (?:teekha|mirchi)/i.test(swap![2]!);
    return {
      call: "search_restaurants",
      args: { restaurant_name: cart.restaurant!.name, query: milder ? undefined : swap![2], ...(milder ? { max_spice: Math.max(0, old.spice_level - 1) } : {}) },
    };
  }
  if (swap && done("search_restaurants")) {
    const cart = done("view_cart") as CartView;
    const old = cart.items.find((i) => parseQuery(swap[1]!).terms.some((t) => i.name.toLowerCase().includes(t))) ?? cart.items.at(-1)!;
    const choice = optionsFrom(done("search_restaurants") as Search).find((d) => d.dish_id !== old.dish_id);
    if (!choice) return { say: `${cart.restaurant!.name} has nothing suitable to swap in. Want me to look at other restaurants?` };
    if (!done("add_to_cart")) return { call: "add_to_cart", args: { dish_id: choice.dish_id, quantity: old.quantity } };
    if (!done("update_cart_item")) return { call: "update_cart_item", args: { dish_id: old.dish_id, quantity: 0 } };
    return { call: "preview_order" };
  }

  if (done("add_to_cart")) return { call: "preview_order" };

  const lastSearch = earlier.findLast((r) => r.name === "search_restaurants" && !r.error)?.data as Search | undefined;
  const option = chosenOption(text) ?? (AGREES.test(text) ? 1 : null);
  if (option && lastSearch && !results.length) {
    const restaurant = lastSearch.did_you_mean[option - 1];
    if (restaurant) return { call: "search_restaurants", args: { restaurant_name: restaurant.name } };
    const dish = optionsFrom(lastSearch)[option - 1];
    // "Order 10 biryanis" → alternatives → "the first one" still means 10.
    if (dish) return { call: "add_to_cart", args: { dish_id: dish.dish_id, quantity: orderQuantity(requestBehindLastSearch(messages, turnStart)) } };
  }

  const found = done("search_restaurants") as Search | undefined;
  if (!found) {
    const q = parseQuery(text);
    if (!q.terms.length && q.maxPrice === null && q.maxEta === null) {
      return { say: "Happy to help! What are you in the mood for: something spicy, something light, or a particular dish? A budget helps too." };
    }
    const named = /\bfrom\s+(?:the\s+)?([a-z][\w' ]+?\d+)\b/i.exec(text)?.[1];
    return { call: "search_restaurants", args: named ? { restaurant_name: named } : { query: text } };
  }
  if (found.did_you_mean.length) {
    return { say: `I couldn't find that restaurant in ${found.applied.city}. Did you mean ${found.did_you_mean.map((r) => `${r.name} (${r.cuisine})`).join(" or ")}?` };
  }
  if (found.exact_match) {
    const terms = parseQuery(text).terms;
    const best = optionsFrom(found)[0]!;
    const pickedRestaurant = found.restaurants.length === 1 && lastSearch?.did_you_mean.some((r) => r.name === found.restaurants[0]!.name);
    if (terms.length || found.applied.max_price !== null || pickedRestaurant) return { call: "add_to_cart", args: { dish_id: best.dish_id, quantity: orderQuantity(text) } };
  }
  const cheapest = found.notes.find((n) => n.startsWith(CHEAPEST));
  const avoided = found.applied.avoiding_allergens.map((a) => a.replace("_", " "));
  const why = found.hidden_for_safety.length ? `I can't offer ${found.hidden_for_safety.slice(0, 2).map((h) => `${h.name} (${h.reasons[0]})`).join(" or ")}. ` : found.exact_match ? "" : "I couldn't find exactly that. ";
  return optionsFrom(found).length ? { say: `${why}Here is what would work${avoided.length ? `, all free of ${avoided.join(" and ")}` : ""}:\n${list(found)}\nWhich one would you like?` } : { say: `${why || "I couldn't find anything. "}${cheapest ? `${cheapest} ` : ""}Want me to raise the price limit, allow more time, or try another dish?` };
}

export const rulesModel: ChatModel = {
  name: "rules",
  async complete({ messages, tools, onText }): Promise<Completion> {
    let move = plan(messages);
    // The ask-or-act gate removed this tool, so the only honest move left is a question.
    if ("call" in move && !tools.some((t) => t.function.name === (move as { call: string }).call)) {
      move = { say: "I'd like to get this right. What would you like to eat: a dish, a cuisine, or something like spicy or light?" };
    }
    const base = { usage: { input: 0, output: 0 }, model: "rules" };
    if ("say" in move) {
      for (const word of move.say.split(/(?<=\s)/)) onText(word);
      return { ...base, text: move.say, toolCalls: [] };
    }
    const args = Object.fromEntries(Object.entries(move.args ?? {}).filter(([, v]) => v !== undefined));
    return { ...base, text: "", toolCalls: [{ id: `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name: move.call, arguments: JSON.stringify(args) } }] };
  },
};

