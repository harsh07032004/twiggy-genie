import { type Allergen, baseDishName } from "@/domain/diet";
import { isMenuWord } from "@/domain/menu";
import type { CartView } from "@/services/cart";
import type { OrderView, placeOrder, previewOrder } from "@/services/orders";
import { CHEAPEST, type searchRestaurants, WHY_NOT } from "@/services/search";
import { isYes, wantsCancel } from "./intent";
import type { Meaning, Memory, Offer } from "./memory";
import { describe, dishWords, EMPTY, type Reading, type Scene } from "./reading";

/**
 * THE PLANNER
 *
 * Carries out a reading, one tool call at a time. It is a pure function: the reading, the ticket and the tool
 * results so far go in, and the next step comes out. Everything that changes a ticket or an order is decided
 * here, in code that can be read and tested, and never by a language model.
 */
type Search = Awaited<ReturnType<typeof searchRestaurants>>;
type Preview = Awaited<ReturnType<typeof previewOrder>>;
type Placed = Awaited<ReturnType<typeof placeOrder>>;

export type Result = { name: string; args: Record<string, unknown>; data: unknown; error: { code: string; message: string } | null };
export type Turn = { reading: Reading; scene: Scene; cart: CartView; memory: Memory; results: Result[] };
export type Say = { say: string; offers?: Offer[]; meanings?: Meaning[]; asked_to_cancel?: boolean };
export type Move = Say | { call: string; args: Record<string, unknown> };

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const words = (allergens: readonly string[]) => allergens.map((a) => a.replace("_", " ")).join(" and ");
const call = (name: string, args: Record<string, unknown> = {}): Move => ({ call: name, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== "")) });
const all = <T>(t: Turn, name: string) => t.results.filter((r) => r.name === name && !r.error).map((r) => r.data as T);
const itemsIn = (cart: { items: { quantity: number; name: string }[] }) => cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");

const EMPTY_TICKET = "Your ticket is empty. What would you like to eat?";

/** Turns "the second one" or "yes" into the thing it stands for. */
export function resolve(reading: Reading, memory: Memory): Reading {
  if (reading.act === "decline") return memory.meanings.find((m) => /^(?:No|Keep)\b/.test(m.label))?.reading ?? reading;
  const picked = reading.act === "choose" ? reading.option : reading.act === "confirm" && !memory.confirmation ? 1 : null;
  if (!picked) return reading;
  const meaning = memory.meanings[picked - 1];
  if (meaning) return meaning.reading;
  const offer = memory.offers[picked - 1];
  if (offer?.kind === "restaurant") return { ...EMPTY, act: "find", restaurant: offer.name, settled: "add" };
  return offer ? { ...EMPTY, act: "choose", option: picked, quantity: reading.quantity } : reading;
}

export function plan(t: Turn): Move {
  const last = t.results.at(-1);
  if (last?.error) return problem(t, last.error);
  if (last?.name === "preview_order") return { say: describePreview(last.data as Preview, t) };

  switch (t.reading.act) {
    case "find": return find(t);
    case "swap": return swap(t);
    case "choose": return choose(t);
    case "quantity": return changeQuantity(t);
    case "remove": return remove(t);
    case "confirm": return confirm(t);
    case "checkout": return t.cart.items.length ? call("preview_order") : { say: EMPTY_TICKET };
    case "show_cart": return showCart(t);
    case "track": return track(t);
    case "cancel": return cancel(t);
    case "decline": return { say: t.cart.items.length ? "No problem, nothing was ordered. Your ticket is still here if you want to change something." : "No problem. Tell me when you feel like eating something." };
    case "chat": return chat(t);
  }
}

/** The panel was split, so the user decides. Each answer carries its complete reading, so nothing is guessed twice. */
export function askWhichMeaning(rivals: readonly Reading[], scene: Scene): Say {
  const meanings: Meaning[] = rivals.slice(0, 3).map((reading) => ({ label: describe(reading, scene), reading: { ...reading, settled: reading.settled ?? ("add" as const) } }));
  if (meanings.length === 1) return { say: `I want to get this right. ${meanings[0]!.label}, is that what you mean?`, meanings: [...meanings, { label: "No, something else", reading: { ...EMPTY, act: "decline" } }] };
  return { say: `I want to get this right. Which did you mean?\n${meanings.map((m, i) => `${i + 1}. ${m.label}`).join("\n")}`, meanings };
}

/** Readers disagree about an allergy. It is kept away from now on, and only the user can lift that. */
export function askAboutAllergy(doubt: readonly Allergen[], reading: Reading): Say {
  const what = doubt.map((a) => ({ peanut: "peanuts", tree_nut: "tree nuts such as cashew", egg: "eggs" })[a as string] ?? a).join(" and ");
  return {
    say: `Quick check, because it matters: are you allergic to ${what}, or do you avoid it? I'll keep it away until you tell me.`,
    meanings: [
      { label: `Yes, keep ${what} away`, reading: { ...reading, avoid: [...new Set([...reading.avoid, ...doubt])], settled: "add" } },
      { label: `No, I can eat ${what}`, reading: { ...reading, avoid: reading.avoid.filter((a) => !doubt.includes(a)), allow: [...doubt], settled: "add" } },
    ],
  };
}

function problem(t: Turn, error: { code: string; message: string }): Move {
  if (error.code === "DIFFERENT_RESTAURANT") {
    return { say: `${error.message.split(" Ask the user")[0]} Shall I start a new ticket?`, meanings: [{ label: "Start a new ticket", reading: { ...t.reading, settled: "new ticket" } }, { label: "Keep this one", reading: { ...EMPTY, act: "checkout" } }] };
  }
  return { say: error.message };
}

// ---------- finding food

function queryFor(r: Reading, dish: string): string {
  const cravings = dish && r.dishes.length > 1 ? [] : r.cravings;
  return [dish, ...cravings, r.cuisine ?? "", r.usual ? "my usual" : "", ...r.avoid.map((a) => `no ${a}`)].filter(Boolean).join(" ");
}
const dishesOf = (s: Search) => s.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name, restaurant_id: r.restaurant_id })));

function find(t: Turn): Move {
  const r = t.reading;
  const here = r.settled === "new ticket" ? null : (t.cart.restaurant?.name ?? null);
  const nothingSaid = !r.dishes.length && !r.cuisine && !r.restaurant && !r.cravings.length && !r.usual && r.max_price === null && r.max_minutes === null && !r.avoid.length;
  if (nothingSaid) return askWhatKind();
  if (t.cart.items.length && !r.dishes.length && !r.restaurant && !r.settled) return askAddOrSwap(t);
  return r.dishes.length > 1 ? findSeveral(t, here) : findOne(t, here);
}

function askWhatKind(): Say {
  const kind = (label: string, cravings: Reading["cravings"]): Meaning => ({ label, reading: { ...EMPTY, act: "find", cravings, settled: "add" } });
  return {
    say: "Happy to help! What are you in the mood for: something spicy, something light, or a particular dish? A budget helps too.",
    meanings: [kind("Something spicy", ["spicy"]), kind("Something light", ["light"]), kind("Something sweet", ["sweet"]), kind("Whatever is quickest", ["fast"])],
  };
}

/** "Something sweet" with a dosa on the ticket: next to the dosa, or in its place? Nobody can know, so ask. */
function askAddOrSwap(t: Turn): Say {
  const last = t.cart.items.at(-1)!;
  const what = describe({ ...t.reading, act: "find" }, t.scene).replace(/^Find /, "");
  const { avoid } = t.reading;
  return {
    say: `${avoid.length ? `Nothing with ${words(avoid)} goes on your ticket. ` : ""}You have ${itemsIn(t.cart)} on ${avoid.length ? "it" : "your ticket"}. Shall I add ${what}, or swap the ${last.name}?`,
    meanings: [
      { label: `Add ${what}`, reading: { ...t.reading, settled: "add" } },
      { label: `Swap the ${last.name}`, reading: { ...t.reading, act: "swap", target: last.name, settled: "add" } },
    ],
  };
}

function findOne(t: Turn, here: string | null): Move {
  const r = t.reading;
  const wanted = r.dishes[0] ?? { name: "", quantity: 1 };
  const search = (restaurant: string | null) =>
    call("search_restaurants", {
      query: queryFor(r, wanted.name), restaurant_name: restaurant ?? undefined,
      // "Biryani for two under 500" is 500 for both.
      max_price: r.max_price ? Math.floor(r.max_price / wanted.quantity) : undefined, max_eta_minutes: r.max_minutes ?? undefined,
    });

  const searches = all<Search>(t, "search_restaurants");
  const found = searches.at(-1);
  if (!found) return search(r.restaurant ?? here);
  if (here && !r.restaurant && searches.length === 1 && !found.exact_match) return search(null);
  if (all(t, "add_to_cart").length) return call("preview_order");
  if (found.did_you_mean.length) {
    return {
      say: `I couldn't find that restaurant in ${found.applied.city}. Did you mean ${found.did_you_mean.map((x) => `${x.name} (${x.cuisine})`).join(" or ")}?`,
      offers: found.did_you_mean.map((x) => ({ kind: "restaurant", label: `${x.name}, ${x.cuisine}`, name: x.name })),
    };
  }
  const best = dishesOf(found)[0];
  const staysHere = !here || best?.restaurant === here;
  const onlyRestaurant = !!r.restaurant && queryFor(r, wanted.name) === "" && !r.settled;
  if (found.exact_match && best && staysHere && !onlyRestaurant) {
    return call("add_to_cart", { dish_id: best.dish_id, quantity: wanted.quantity, replace_cart: r.settled === "new ticket" ? true : undefined });
  }
  return offerDishes(t, found, wanted.quantity, here);
}

function offerDishes(t: Turn, found: Search, quantity: number, here: string | null): Say {
  const options = dishesOf(found).slice(0, 4);
  const avoided = found.applied.avoiding_allergens;
  const hidden = found.hidden_for_safety.slice(0, 2);
  const elsewhere = here !== null && options.some((d) => d.restaurant !== here);
  const cheapest = found.notes.find((n) => n.startsWith(CHEAPEST));
  const whyNot = found.notes.find((n) => WHY_NOT.test(n));
  const why = hidden.length
    ? `I can't offer ${hidden.map((h) => `${h.name} (${h.reasons[0]})`).join(" or ")}. `
    : found.exact_match ? (elsewhere ? `${here} doesn't have that. ` : "") : `${whyNot ?? "I couldn't find exactly that."} `;
  if (!options.length) return { say: `${why || "I couldn't find anything. "}${cheapest ? `${cheapest} ` : ""}Want me to raise the price limit, allow more time, or try another dish?` };
  const lines = options.map((d, i) => `${i + 1}. ${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min`);
  return {
    say: `${why}Here is what would work${avoided.length ? `, all free of ${words(avoided)}` : ""}:\n${lines.join("\n")}\nWhich one would you like?${elsewhere ? " An order comes from one restaurant, so this would start a new ticket." : ""}`,
    offers: options.map((d) => ({ kind: "dish", label: `${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min`, dish_id: d.dish_id, quantity, new_ticket: here !== null && d.restaurant !== here })),
  };
}

/** Several dishes in one message: find the restaurant that can cook the most of them. */
function findSeveral(t: Turn, here: string | null): Move {
  const { reading: r } = t;
  const searches = all<Search>(t, "search_restaurants");
  const next = r.dishes[searches.length];
  if (next) {
    return call("search_restaurants", { query: queryFor(r, next.name), restaurant_name: r.restaurant ?? here ?? undefined, max_price: r.max_price ?? undefined, max_eta_minutes: r.max_minutes ?? undefined, limit: 20 });
  }
  const { items } = bestKitchen(r, searches);
  if (!items.length) {
    if (here) return { say: `${here} has none of those. Shall I start a new ticket somewhere that does?`, meanings: [{ label: "Start a new ticket", reading: { ...r, settled: "new ticket" } }, { label: "Keep this one", reading: { ...EMPTY, act: "checkout" } }] };
    return offerDishes(t, searches[0]!, r.dishes[0]!.quantity, here);
  }
  const item = items[all(t, "add_to_cart").length];
  return item ? call("add_to_cart", { dish_id: item.dish_id, quantity: item.quantity, replace_cart: r.settled === "new ticket" && item === items[0] ? true : undefined }) : call("preview_order");
}

function bestKitchen(r: Reading, searches: readonly Search[]) {
  const kitchens = new Map<string, { items: { dish_id: string; quantity: number }[]; missing: string[]; places: number }>();
  const ids = new Set(searches.filter((s) => s.exact_match).flatMap((s) => s.restaurants.map((x) => x.restaurant_id)));
  for (const id of ids) {
    const kitchen = { items: [] as { dish_id: string; quantity: number }[], missing: [] as string[], places: 0 };
    r.dishes.forEach((wanted, i) => {
      const place = searches[i]?.exact_match ? searches[i].restaurants.findIndex((x) => x.restaurant_id === id) : -1;
      if (place < 0) return kitchen.missing.push(wanted.name);
      kitchen.items.push({ dish_id: searches[i]!.restaurants[place]!.dishes[0]!.dish_id, quantity: wanted.quantity });
      kitchen.places += place;
    });
    kitchens.set(id, kitchen);
  }
  return [...kitchens.values()].sort((a, b) => b.items.length - a.items.length || a.places - b.places)[0] ?? { items: [], missing: [], places: 0 };
}

// ---------- changing the ticket

const itemMeant = (t: Turn) => t.cart.items.find((i) => i.name === t.reading.target) ?? t.cart.items.at(-1);

function swap(t: Turn): Move {
  const r = t.reading;
  const old = itemMeant(t);
  if (!old) return find({ ...t, reading: { ...r, act: "find" } });
  const kitchen = t.cart.restaurant!.name;
  const found = all<Search>(t, "search_restaurants")[0];
  if (!found) {
    const cravings = r.cravings.filter((c) => c !== "mild" && c !== "cheap");
    return call("search_restaurants", {
      restaurant_name: kitchen, query: queryFor({ ...r, cravings }, r.dishes[0]?.name ?? ""),
      max_spice: r.cravings.includes("mild") ? Math.max(0, old.spice_level - 1) : undefined, max_price: r.cravings.includes("cheap") ? old.unit_price - 1 : (r.max_price ?? undefined),
    });
  }
  const other = found.exact_match ? dishesOf(found).find((d) => baseDishName(d.name) !== baseDishName(old.name)) : undefined;
  if (!other) {
    const better = r.cravings.map((c) => (c === "mild" ? "milder" : c === "cheap" ? "cheaper" : c)).join(", ");
    const nothing = r.dishes[0] ? `${kitchen} has no ${r.dishes[0].name} that suits you` : `${kitchen} has no other${better ? ` ${better}` : ""} dish that suits you`;
    return {
      say: `${nothing}. Shall I look at other restaurants? That would start a new ticket.`,
      meanings: [{ label: "Look at other restaurants", reading: { ...r, act: "find", target: null, settled: "new ticket" } }, { label: `Keep the ${old.name}`, reading: { ...EMPTY, act: "checkout" } }],
    };
  }
  if (!all(t, "add_to_cart").length) return call("add_to_cart", { dish_id: other.dish_id, quantity: old.quantity });
  if (!all(t, "update_cart_item").length) return call("update_cart_item", { dish_id: old.dish_id, quantity: 0 });
  return call("preview_order");
}

function choose(t: Turn): Move {
  const offer = t.memory.offers[(t.reading.option ?? 0) - 1];
  // "The second one" with no list on screen. Show what there is instead of guessing.
  if (!t.scene.options.length) {
    return t.cart.items.length ? call("preview_order") : { say: "There's no list open right now. What would you like to eat?" };
  }
  if (offer?.kind !== "dish") return { say: "Which one would you like? You can say the number or the name." , offers: t.memory.offers, meanings: t.memory.meanings };
  if (all(t, "add_to_cart").length) return call("preview_order");
  return call("add_to_cart", { dish_id: offer.dish_id, quantity: t.reading.quantity ?? offer.quantity, replace_cart: offer.new_ticket || undefined });
}

function changeQuantity(t: Turn): Move {
  const item = itemMeant(t);
  if (!item) return { say: "Your ticket is empty, so I'm not sure what to change. What would you like to eat?" };
  if (t.reading.quantity === null) return { say: `How many ${item.name} would you like? For example, say "make it 3".` };
  return all(t, "update_cart_item").length ? call("preview_order") : call("update_cart_item", { dish_id: item.dish_id, quantity: t.reading.quantity });
}

function remove(t: Turn): Move {
  const item = itemMeant(t);
  if (!item) return { say: EMPTY_TICKET };
  const after = all<CartView>(t, "update_cart_item")[0];
  if (!after) return call("update_cart_item", { dish_id: item.dish_id, quantity: 0 });
  return after.items.length ? call("preview_order") : { say: `Taken off. ${EMPTY_TICKET}` };
}

function showCart(t: Turn): Move {
  const cart = all<CartView>(t, "view_cart")[0];
  if (!cart) return call("view_cart");
  return { say: cart.items.length ? `You have ${itemsIn(cart)} from ${cart.restaurant!.name}. Total ${rupees(cart.total)}. Say "show me the order preview" when you're ready.` : EMPTY_TICKET };
}

// ---------- ordering

function confirm(t: Turn): Move {
  const placed = all<Placed>(t, "place_order")[0];
  if (placed) {
    return { say: placed.order ? `${placed.message} You can follow it here or ask me where it is.` : `${/₹[\d,]+/.exec(placed.message)?.[0] ?? "This"} is a big order, so I'm checking once more: do you want me to place it?` };
  }
  // The panel heard a yes, but only a plain yes to a preview the user has seen may place an order.
  if (t.memory.confirmation && isYes(t.scene.text)) return call("place_order", { confirmation_id: t.memory.confirmation });
  return t.cart.items.length ? call("preview_order") : { say: EMPTY_TICKET };
}

function describePreview(p: Preview, t: Turn): string {
  const r = t.reading;
  const notes = [...p.warnings];
  if (r.dishes.length > 1 && r.act === "find") {
    const { missing } = bestKitchen(r, all<Search>(t, "search_restaurants"));
    if (missing.length) notes.unshift(`No restaurant here has all of that, so ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not on it.`);
  }
  if (r.act === "find" && r.max_price && p.total > r.max_price) notes.unshift(`That is more than the ${rupees(r.max_price)} you mentioned.`);
  const items = p.items.map((i) => `${i.quantity} × ${i.name} (${rupees(i.line_total)})`).join(", ");
  return `Here's your order from ${p.restaurant.name}: ${items}. Total ${rupees(p.total)}, arriving in about ${p.eta_minutes} minutes at ${p.deliver_to}.${notes.map((n) => ` ${n}`).join("")} Shall I place it? Say yes to confirm.`;
}

function track(t: Turn): Move {
  const order = all<OrderView>(t, "track_order")[0];
  if (!order) return call("track_order");
  return { say: `Your order from ${order.restaurant.name} is ${order.status.toLowerCase().replaceAll("_", " ")}${order.minutes_left ? `, about ${order.minutes_left} minutes to go` : ""}.` };
}

function cancel(t: Turn): Move {
  const cancelled = all<OrderView>(t, "cancel_order")[0];
  if (cancelled) return { say: `Done, your order from ${cancelled.restaurant.name} is cancelled.` };
  if (!t.scene.orderRunning && t.cart.items.length) return { say: `Nothing has been ordered yet, so there is nothing to cancel. Your ticket has ${itemsIn(t.cart)}.` };
  const order = all<OrderView>(t, "track_order")[0];
  if (!order) return call("track_order");
  if (!order.can_cancel) return { say: `Your order from ${order.restaurant.name} is ${order.status.toLowerCase().replaceAll("_", " ")}, so it can't be cancelled any more.` };
  if (wantsCancel(t.scene.text) || t.memory.asked_to_cancel) return call("cancel_order", { order_id: order.order_id });
  return { say: `Do you want me to cancel your order from ${order.restaurant.name}?`, asked_to_cancel: true, meanings: [{ label: "Yes, cancel it", reading: { ...EMPTY, act: "cancel" } }, { label: "No, keep it", reading: { ...EMPTY, act: "track" } }] };
}

// ---------- talking

/** Without a language model Genie can still note an allergy, and state the facts about a dish. */
function chat(t: Turn): Move {
  const { avoid } = t.reading;
  if (avoid.length) {
    const cart = all<CartView>(t, "view_cart")[0];
    if (!cart) return call("view_cart");
    const noted = `Noted: no ${words(avoid)} in this chat. Add it to your profile to keep it for good.`;
    if (!cart.problems.length) return { say: `${noted} ${cart.items.length ? "Your ticket is fine as it is." : "What would you like to eat?"}` };
    const bad = cart.items.find((i) => cart.problems.some((p) => p.includes(i.name)))!;
    return {
      say: `${noted} Your ticket has a problem now: ${cart.problems.join("; ")}. Shall I swap the ${bad.name}?`,
      meanings: [{ label: `Swap the ${bad.name}`, reading: { ...EMPTY, act: "swap", target: bad.name } }, { label: `Take the ${bad.name} off`, reading: { ...EMPTY, act: "remove", target: bad.name } }],
    };
  }
  if (/\b(?:thanks?|thank you|great|shukriya|dhanyavaad)\b/i.test(t.scene.text)) return { say: "Happy to help. Enjoy your food!" };
  const dish = dishWords(t.scene.text).filter(isMenuWord).join(" ");
  const found = all<Search>(t, "search_restaurants")[0];
  if (dish && !found) return call("search_restaurants", { query: dish });
  const fact = found && dishesOf(found)[0];
  if (fact && found.exact_match) {
    return {
      say: `${fact.name} from ${fact.restaurant} costs ${rupees(fact.price)}, has spice level ${fact.spice_level} of 5 and ${fact.allergens.length ? `contains ${words(fact.allergens)}` : "has none of the allergens we track"}. Shall I add it?`,
      offers: [{ kind: "dish", label: `${fact.name} from ${fact.restaurant}`, dish_id: fact.dish_id, quantity: 1, new_ticket: !!t.cart.restaurant && t.cart.restaurant.name !== fact.restaurant }],
    };
  }
  return { say: "I can find food that fits your diet, allergies and budget, change your ticket, place the order after your yes, and tell you where it is. What would you like to eat?" };
}
