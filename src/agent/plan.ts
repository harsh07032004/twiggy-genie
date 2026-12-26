import { type Allergen, allergensNamed, baseDishName } from "@/domain/diet";
import { DISH_KINDS, isMenuWord } from "@/domain/menu";
import { rupees } from "@/domain/money";
import type { CartView } from "@/services/cart";
import type { OrderView, placeOrder, previewOrder } from "@/services/orders";
import { CHEAPEST, type searchRestaurants, UNRELATED, WHY_NOT } from "@/services/search";
import { factAbout, type Profile } from "./facts";
import { asksWhatIsInIt, dishAskedAbout, isYes, type Manner, orderQuantity, wantsAllGone, comparedIn, startsOver, wantsCancel, wantsList, wantsOthers, wantsSurprise, wantsToLook } from "./intent";
import { MAX_QUANTITY } from "@/services/cart";
import { tooMany } from "./limits";
import type { Later, Meaning, Memory, Offer } from "./memory";
import { type Craving, describe, DIET_WORDS, dishWords, EMPTY, type Reading, type Scene } from "./reading";

/**
 * THE PLANNER
 *
 * Carries out a reading, one tool call at a time. It is a pure function: the reading, the ticket and the tool
 * results so far go in, and the next step comes out. Everything that changes a ticket or an order is decided
 * here, in code that can be read and tested, and never by a language model.
 *
 * A change is never "add this". It is a GOAL: everything that should be on the ticket, and in the orders after it,
 * once the message is dealt with. The steps are the difference between that and what is there now. So a dish can't
 * be added twice or get lost on the way: it is either in the goal, or the reply says why not.
 */
type Search = Awaited<ReturnType<typeof searchRestaurants>>;
type Preview = Awaited<ReturnType<typeof previewOrder>>;
type Placed = Awaited<ReturnType<typeof placeOrder>>;

export type Result = { name: string; args: Record<string, unknown>; data: unknown; error: { code: string; message: string } | null };
export type Turn = {
  reading: Reading; scene: Scene; cart: CartView; user: Profile; memory: Memory; results: Result[];
  /** The second half of a message that asked for two things: "make that two, and add a dosa". */
  then?: { reading: Reading; text: string };
  /** Where that half starts from: the ticket as the first half leaves it. */
  start?: Goal["goal"];
  /** Orders on their way, newest first. */
  running: readonly OrderView[];
  /** Which cravings somebody in this city can satisfy for this user, so Genie never suggests what nobody sells. */
  served: readonly Craving[];
};
export type Say = {
  say: string; offers?: Offer[]; meanings?: Meaning[]; which?: boolean; asked?: boolean; asked_to_cancel?: boolean;
  /** What these become once this is said. Left out: they stay as they are. */
  later?: Later[]; touched?: string[];
  /** What "show me something else" goes on from. */
  more?: Memory["more"];
};
export type Move = Say | { call: string; args: Record<string, unknown> };

type Item = Later["items"][number];
type Goal = { goal: { ticket: Later | null; later: Later[] }; notes?: string[]; more?: Memory["more"]; /** What is on the ticket when the steps begin. */ from?: Later | null; /** Said in place of the preview. */ instead?: Say };

const listed = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const plainly = (allergens: readonly string[]) => listed(allergens.map((a) => a.replace("_", " ")));
const call = (name: string, args: Record<string, unknown> = {}): Move => ({ call: name, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== "")) });
const all = <T>(t: Turn, name: string) => t.results.filter((r) => r.name === name && !r.error).map((r) => r.data as T);
const itemsIn = (items: readonly { quantity: number; name: string }[]) => items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
const sum = (items: readonly Item[]) => items.reduce((total, i) => total + i.quantity * i.price, 0);

const EMPTY_TICKET = "Your ticket is empty. What would you like to eat?";

/** Turns "the second one" or "yes" into the thing it stands for. */
export function resolve(reading: Reading, memory: Memory): Reading {
  if (reading.act === "decline") return memory.meanings.find((m) => /^(?:No|Keep)\b/.test(m.label))?.reading ?? reading;
  if (reading.act === "confirm" && !memory.confirmation && memory.which) return { ...EMPTY, act: "choose" };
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
  if (last?.error?.code === "CART_BLOCKED" && last.name === "preview_order") {
    // Something on the ticket broke a rule, such as a diet they told us about later. What they just asked for is done all the same.
    const done = decide({ ...t, results: t.results.slice(0, -1) });
    if ("goal" in done) return reach(t, done, problem(t, last.error));
  }
  if (last?.error) return problem(t, last.error);
  const next = decide(t);
  return "goal" in next ? reach(t, next) : next;
}

function decide(t: Turn): Move | Goal {
  const first = carryOut(t);
  if (!t.then || "call" in first) return first;
  const { reading, text } = t.then;
  if ("say" in first && first.meanings) return { ...first, say: `${first.say} Your other wish comes after this.` };
  const start = "goal" in first ? first.goal : now(t);
  const second = carryOut({ ...t, then: undefined, start, scene: { ...t.scene, text }, reading: { ...reading, settled: reading.settled ?? "add" } });
  const notes = "goal" in first ? (first.notes ?? []) : [first.say];
  if ("goal" in second) return { ...second, notes: [...notes, ...(second.notes ?? [])] };
  // The second half needs an answer first. What was clear is done all the same.
  return "call" in second ? second : { goal: start, notes, instead: second };
}

function carryOut(t: Turn): Move | Goal {
  switch (t.reading.act) {
    case "find": return find(t);
    case "swap": return swap(t);
    case "choose": return choose(t);
    case "quantity": return changeQuantity(t);
    case "remove": return remove(t);
    case "confirm": return confirm(t);
    case "checkout": return isEmpty(now(t)) ? { say: EMPTY_TICKET } : { goal: now(t) };
    case "show_cart": return showCart(t);
    case "track": return track(t);
    case "cancel": return cancel(t);
    case "decline": return decline(t);
    case "chat": return chat(t);
  }
}

// ---------- goals and the way there

const isEmpty = (goal: Goal["goal"]) => !goal.ticket && !goal.later.length;
const ticketOf = (cart: CartView): Later | null =>
  cart.items.length ? { restaurant: cart.restaurant!.name, items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, price: i.unit_price, allergens: [...i.allergens] })) } : null;

/** Groups without dishes disappear, and when the ticket is empty the next order moves up. */
function tidy(ticket: Later | null, later: readonly Later[]): Goal["goal"] {
  const groups = [ticket, ...later].filter((g): g is Later => !!g && g.items.length > 0);
  return { ticket: groups[0] ?? null, later: groups.slice(1) };
}
const now = (t: Turn): Goal["goal"] => t.start ?? tidy(ticketOf(t.cart), t.memory.later);
const everything = (goal: Goal["goal"]): Item[] => [goal.ticket, ...goal.later].flatMap((g) => g?.items ?? []);
/** The same goal with some items changed. Quantity 0 takes an item off. */
function edited(goal: Goal["goal"], change: (item: Item) => number): Goal["goal"] {
  const edit = (g: Later): Later => ({ ...g, items: g.items.map((i) => ({ ...i, quantity: change(i) })).filter((i) => i.quantity > 0) });
  return tidy(goal.ticket && edit(goal.ticket), goal.later.map(edit));
}

/** The next tool call on the way from the ticket as it is to the ticket as it should be, and then the preview. */
function reach(t: Turn, { goal, notes = [], more, from = ticketOf(t.cart), instead }: Goal, blocked?: Move): Move {
  const before = from?.items ?? [];
  const wanted = goal.ticket?.items ?? [];
  const moving = from !== null && goal.ticket !== null && from.restaurant !== goal.ticket.restaurant;
  const steps: Move[] = moving
    ? wanted.map((i, n) => call("add_to_cart", { dish_id: i.dish_id, quantity: i.quantity, replace_cart: n === 0 ? true : undefined }))
    : [
        ...wanted.flatMap((i) => {
          const old = before.find((b) => b.dish_id === i.dish_id);
          if (!old) return [call("add_to_cart", { dish_id: i.dish_id, quantity: i.quantity })];
          return old.quantity === i.quantity ? [] : [call("update_cart_item", { dish_id: i.dish_id, quantity: i.quantity })];
        }),
        // Last, so that a dish the shop refuses doesn't cost the user the one they had.
        ...before.filter((b) => !wanted.some((i) => i.dish_id === b.dish_id)).map((b) => call("update_cart_item", { dish_id: b.dish_id, quantity: 0 })),
      ];
  const step = steps[t.results.filter((r) => r.name === "add_to_cart" || r.name === "update_cart_item").length];
  if (step) return step;

  const had = new Map([...before, ...t.memory.later.flatMap((g) => g.items)].map((i) => [i.dish_id, i.quantity]));
  const touched = everything(goal).filter((i) => had.get(i.dish_id) !== i.quantity).map((i) => i.dish_id);
  const after = { later: goal.later, ...(touched.length && { touched }), ...(more && { more }) };
  if (blocked && "say" in blocked) return { ...after, ...blocked, say: [...notes, touched.length || had.size > everything(goal).length ? `You now have ${itemsIn(everything(goal))}.` : "", blocked.say].filter(Boolean).join(" ") };
  if (instead) return { ...after, ...instead, say: [...notes, isEmpty(goal) ? "That's off your ticket." : `You now have ${itemsIn(everything(goal))}.`, instead.say].join(" ") };
  if (!goal.ticket) return { say: [...notes, `Taken off. ${EMPTY_TICKET}`].join(" "), ...after, touched: [] };
  const preview = all<Preview>(t, "preview_order").at(-1);
  return preview ? { say: describePreview(preview, goal, notes), ...after } : call("preview_order");
}

function describePreview(p: Preview, { later }: Goal["goal"], notes: readonly string[]): string {
  const line = (items: readonly { quantity: number; name: string; price: number }[]) => items.map((i) => `${i.quantity} × ${i.name} (${rupees(i.price)})`).join(", ");
  const items = line(p.items.map((i) => ({ ...i, price: i.line_total })));
  const total = p.total + later.reduce((n, g) => n + sum(g.items), 0);
  const said = (words: readonly string[]) => words.map((w) => `${w} `).join("");
  if (!later.length) {
    return `${said(notes)}Here's your order from ${p.restaurant.name}: ${items}. Total ${rupees(p.total)}, arriving in about ${p.eta_minutes} minutes at ${p.deliver_to}. ${said(p.warnings)}Shall I place it? Say yes to confirm.`;
  }
  const next = later.map((g, i) => `${i + 2}. ${g.restaurant}: ${line(g.items.map((x) => ({ ...x, price: x.price * x.quantity })))}`);
  return `${said(notes)}Here is the plan for ${p.deliver_to}:\n1. ${p.restaurant.name}: ${items}, about ${p.eta_minutes} minutes\n${next.join("\n")}\nTogether ${rupees(total)}. ${said(p.warnings)}Shall I place the first one? ${later.length > 1 ? "Each of the others waits" : "The second waits"} for its own yes.`;
}

// ---------- when the shop says no

function problem(t: Turn, error: { code: string; message: string }): Move {
  const placed = all<Placed>(t, "place_order")[0];
  if (placed?.order) return { say: `${placed.message} I couldn't set up the next one, though. ${error.message}`, later: [], touched: [] };
  if (error.code === "DIFFERENT_RESTAURANT") {
    return { say: `${error.message.split(" Ask the user")[0]} Shall I start a new ticket?`, meanings: [{ label: "Start a new ticket", reading: { ...t.reading, settled: "instead" } }, { label: "Keep this one", reading: { ...EMPTY, act: "checkout" } }] };
  }
  // Their yes came too late, or something changed after the preview. Show the order as it is now and ask again.
  if (error.code.startsWith("CONFIRMATION_") && t.cart.items.length && !t.results.some((r) => r.name === "preview_order")) return call("preview_order");
  if (error.code === "CONFIRMATION_USED") return { say: "That order is already placed, so I didn't order it again." };
  if (error.code.startsWith("CONFIRMATION_")) return { say: EMPTY_TICKET };
  if (error.code === "CART_BLOCKED") {
    const bad = t.cart.items.find((i) => error.message.includes(i.name));
    if (bad) return { say: `${error.message.replace("This cart can't be ordered", "I can't order this as it is")} Shall I swap the ${bad.name}?`, meanings: swapOrDrop(bad.name) };
  }
  return { say: error.message };
}
function ticketHasProblem(cart: CartView): Say {
  const bad = cart.items.find((i) => cart.problems.some((p) => p.includes(i.name)))!;
  return { say: `Your ticket has a problem now: ${cart.problems.join("; ")}. Shall I swap the ${bad.name}?`, meanings: swapOrDrop(bad.name) };
}
const swapOrDrop = (name: string): Meaning[] => [
  { label: `Swap the ${name}`, reading: { ...EMPTY, act: "swap", target: name } },
  { label: `Take the ${name} off`, reading: { ...EMPTY, act: "remove", target: name } },
];

// ---------- questions

/** The different things a message could mean. Two answers that read the same are one answer. */
export function meaningsOf(rivals: readonly Reading[], scene: Scene): Meaning[] {
  const all = rivals.map((reading): Meaning => ({ label: describe(reading, scene), reading: { ...reading, settled: reading.settled ?? "add" } }));
  // "Chicken biryani" beats "umm chicken biryani".
  const known = (r: Reading) => r.dishes.every((d) => dishWords(d.name).every(isMenuWord));
  const clean = all.some((m) => m.reading.act === "find" && m.reading.dishes.length && known(m.reading)) ? all.filter((m) => m.reading.act !== "find" || known(m.reading)) : all;
  return clean.filter((m, i) => clean.findIndex((x) => x.label === m.label) === i).slice(0, 3);
}
/** The panel was split, so the user decides. Each answer carries its complete reading, so nothing is guessed twice. */
export function askWhichMeaning(meanings: Meaning[]): Say {
  return { say: `I want to get this right. Which did you mean?\n${meanings.map((m, i) => `${i + 1}. ${m.label}`).join("\n")}`, meanings, which: true, asked: true };
}

/** Readers disagree about an allergy. It is kept away from now on, and only the user can lift that. */
export function askAboutAllergy(doubt: readonly Allergen[], reading: Reading): Say {
  const what = doubt.map((a) => ({ peanut: "peanuts", tree_nut: "tree nuts such as cashew", egg: "eggs" })[a as string] ?? a).join(" and ");
  return {
    say: `Quick check, because it matters: are you allergic to ${what}, or do you avoid it? I'll keep it away until you tell me.`,
    meanings: [
      { label: `Yes, keep ${what} away`, reading: { ...reading, avoid: [...new Set([...reading.avoid, ...doubt])], settled: reading.settled ?? "add" } },
      { label: `No, I can eat ${what}`, reading: { ...reading, avoid: reading.avoid.filter((a) => !doubt.includes(a)), allow: [...doubt], settled: reading.settled ?? "add" } },
    ],
  };
}

const KINDS: [Craving, string][] = [["spicy", "Something spicy"], ["light", "Something light"], ["sweet", "Something sweet"], ["filling", "Something filling"]];
function askWhatKind(t: Turn): Say {
  const kind = (label: string, cravings: Reading["cravings"]): Meaning => ({ label, reading: { ...EMPTY, act: "find", cravings, settled: "add" } });
  const kinds = KINDS.filter(([craving]) => t.served.includes(craving)).slice(0, 3);
  return {
    say: `Happy to help! What are you in the mood for: ${kinds.map(([craving]) => `something ${craving}`).concat("a particular dish").join(", ").replace(/, ([^,]+)$/, " or $1")}? A budget helps too.`,
    meanings: [...kinds.map(([craving, label]) => kind(label, [craving])), kind("Whatever is quickest", ["fast"])],
    which: true,
  };
}

/** "Something sweet" with a dosa on the ticket: next to the dosa, or in its place? Nobody can know, so ask. */
function askAddOrSwap(t: Turn): Say {
  const last = everything(now(t)).at(-1)!;
  const what = describe({ ...t.reading, act: "find" }, t.scene).replace(/^./, (c) => c.toLowerCase());
  const { avoid } = t.reading;
  return {
    say: `${avoid.length ? `Nothing with ${plainly(avoid)} goes on your ticket. ` : ""}You have ${itemsIn(everything(now(t)))} on ${avoid.length ? "it" : "your ticket"}. Shall I add ${what}, or swap the ${last.name}?`,
    meanings: [
      { label: `Add ${what}`, reading: { ...t.reading, settled: "add" } },
      { label: `Swap the ${last.name}`, reading: { ...t.reading, act: "swap", target: last.name, settled: "add" } },
    ],
    which: true,
  };
}

/** "Take it off" or "make it two" with several dishes there. */
function askWhichDish(question: string, items: readonly Item[], reading: Reading): Say {
  return { say: `${question} You have ${itemsIn(items)}.`, meanings: items.slice(0, 5).map((i) => ({ label: i.name, reading: { ...reading, target: i.name } })), which: true };
}

// ---------- finding food

/** One thing to find: a dish, or only a craving. */
type Wish = { name: string; quantity: number; size?: string; craving?: Craving };
type Found = Search["restaurants"][number]["dishes"][number] & { restaurant: string };

const dishesOf = (s: Search): Found[] => s.restaurants.flatMap((r) => r.dishes.map((d) => ({ ...d, restaurant: r.name })));
const sizeIn = (name: string) => /\((\w+)\)$/.exec(name)?.[1]?.toLowerCase();
/** "Masala dosa" is a dish of its own, so a Mysore Masala Dosa is something else. "Dosa" can be either. */
const kindNamed = (wish: Wish) => {
  const words = dishWords(wish.name).sort().join();
  return DISH_KINDS.find((k) => dishWords(k).sort().join() === words);
};
/** Is this what "biryani" or "pani puri special" means? */
const isWished = (name: string, wish: Wish) => {
  if (!wish.name || (wish.size && sizeIn(name) !== wish.size)) return false;
  const kind = kindNamed(wish);
  return kind ? baseDishName(name) === kind : dishWords(wish.name).every((w) => dishWords(name).includes(w));
};
const itemFrom = (d: Found, quantity: number): Item => ({ dish_id: d.dish_id, name: d.name, quantity, price: d.price, allergens: [...d.allergens] });

function queryFor(r: Reading, wish: Wish): string {
  const cravings = wish.craving ? [wish.craving] : wish.name && r.dishes.length > 1 ? [] : r.cravings.filter((c) => !r.aside?.includes(c));
  // In "a paneer biryani and something veg" the word is about the second one.
  const diet = r.diet && (r.dishes.length < 2 || !wish.name) ? r.diet.toLowerCase() : "";
  return [wish.name, wish.size ?? "", diet, ...cravings, r.cuisine ?? "", r.usual ? "my usual" : "", ...r.avoid.map((a) => `no ${a}`)].filter(Boolean).join(" ");
}

const NONVEG = /\bnon[ -]?veg\w*|\bmeat\b/i;
function find(t: Turn): Move | Goal {
  const r = t.reading;
  const nothingSaid = !r.dishes.length && !r.cuisine && !r.restaurant && !r.cravings.length && !r.usual && r.max_price === null && r.max_minutes === null && !r.avoid.length;
  // "Non veg khana": any dish will do, as long as there is meat in it. A vegetarian hears why not.
  if (nothingSaid && NONVEG.test(t.scene.text)) return find({ ...t, reading: { ...r, dishes: [{ name: "chicken", quantity: orderQuantity(t.scene.text) }] } });
  // "We are all vegetarian", with a chicken biryani on the ticket.
  if (nothingSaid && r.diet && t.cart.problems.length) return ticketHasProblem(t.cart);
  if (nothingSaid && (r.diet || [wantsList, wantsOthers, wantsSurprise].some((wants) => wants(t.scene.text)))) {
    const found = all<Search>(t, "search_restaurants")[0];
    if (!found) return call("search_restaurants", { query: r.diet?.toLowerCase() ?? "", limit: 20 });
    const had = everything(now(t));
    const base = startsOver(t.scene.text) ? { ticket: null, later: [] } : now(t);
    const pick = wantsSurprise(t.scene.text) && dishesOf(found).find((d) => (!base.ticket || d.restaurant === base.ticket.restaurant) && !had.some((i) => baseDishName(i.name) === baseDishName(d.name)));
    return pick ? { goal: withPicks(base, [{ restaurant: pick.restaurant, items: [itemFrom(pick, orderQuantity(t.scene.text))] }]) } : offerDishes(t, found, { name: "", quantity: 1 }, base, []);
  }
  if (nothingSaid) return askWhatKind(t);
  const start = now(t);
  const looks = wantsToLook(t.scene.text) && r.dishes.length < 2;
  if (!isEmpty(start) && !r.dishes.length && !r.restaurant && !r.settled && !looks) return askAddOrSwap(t);

  // 1. What stays? "Only" clears the ticket, "nope" undoes what Genie just did, a swap takes one dish off.
  const wishes: Wish[] = r.dishes.length ? [...r.dishes, ...(r.aside ?? []).map((craving) => ({ name: "", quantity: 1, craving }))] : [{ name: "", quantity: 1 }];
  const goes = (i: Item) => {
    if (wishes.some((w) => isWished(i.name, w))) return false;
    const otherSize = r.dishes.some((w) => w.size && isWished(i.name, { ...w, size: undefined }));
    return otherSize || r.settled === "instead" || i.name === r.target || (r.settled === "fix" && t.memory.touched.includes(i.dish_id));
  };
  const gone = everything(start).filter(goes);
  const kept = edited(start, (i) => (goes(i) ? 0 : i.quantity));

  // 2. What of the wish is there already? That is never added a second time by accident.
  const there = (w: Wish) => everything(kept).find((i) => isWished(i.name, w));
  const fresh = wishes.filter((w) => !there(w));
  const amount = (i: Item) => {
    const w = wishes.find((x) => there(x)?.dish_id === i.dish_id);
    if (!w) return i.quantity;
    if (r.settled === "more") return i.quantity + w.quantity;
    return r.settled === "instead" || r.settled === "fix" ? (w.quantity > 1 ? w.quantity : i.quantity) : Math.max(i.quantity, w.quantity);
  };
  const base = edited(kept, amount);
  if (!fresh.length) {
    const only = wishes.length === 1 && !gone.length && r.settled !== "more" ? there(wishes[0]!) : undefined;
    if (only && amount(only) === only.quantity && (!r.settled || r.settled === "add")) return askOneMore(only);
    return { goal: base };
  }

  // 3. Look for the rest, all over the city.
  const several = looks || fresh.length > 1 || !isEmpty(base) || seenBefore(t).size > 0;
  const searches = all<Search>(t, "search_restaurants");
  const next = fresh[searches.length];
  if (next) {
    return call("search_restaurants", {
      query: queryFor(r, next), restaurant_name: r.restaurant ?? undefined, max_eta_minutes: r.max_minutes ?? undefined, limit: several ? 20 : undefined,
      // "Biryani for two under 500" is 500 for both.
      max_price: r.max_price ? Math.floor(r.max_price / next.quantity) : undefined,
    });
  }
  const [first] = searches;
  if (first!.did_you_mean.length) {
    return {
      say: `I couldn't find that restaurant in ${first!.applied.city}. Did you mean ${first!.did_you_mean.map((x) => `${x.name} (${x.cuisine})`).join(" or ")}?`,
      offers: first!.did_you_mean.map((x) => ({ kind: "restaurant", label: `${x.name}, ${x.cuisine}`, name: x.name })),
    };
  }
  // "Something sweet" is never what they already have, or just turned down.
  const known = new Set([...gone, ...everything(base)].map((i) => baseDishName(i.name)));
  const pools = fresh.map((wish, i) => {
    const search = searches[i]!;
    const dishes = search.exact_match ? dishesOf(search).filter((d) => wish.name || !known.has(baseDishName(d.name))) : [];
    // Paneer biryani is vegetarian too, but who says "veg biryani" gets the one that is called that, if there is one.
    const exact = dishes.filter((d) => baseDishName(d.name) === kindNamed(wish));
    const literal = exact.length ? exact : dishes.filter((d) => isWished(d.name, wish));
    const best = literal.length ? literal : dishes;
    // And what is on the ticket already can't be the answer to a new wish, unless they asked for more of it.
    const others = r.settled === "more" ? best : best.filter((d) => !everything(base).some((i) => i.dish_id === d.dish_id));
    return { wish, search, dishes: others, have: others.length ? undefined : best[0] };
  });
  const hits = pools.filter((p) => p.dishes.length);
  const covered = pools.flatMap((p) => (p.have ? [`You already have the ${p.have.name}, and that is the only ${p.wish.name || "dish"} I can get you.`] : []));
  // "Order from Spice House 7": show what they have instead of picking for the user.
  const onlyRestaurant = !!r.restaurant && queryFor(r, wishes[0]!) === "" && !r.settled;
  if (!hits.length && covered.length) return { goal: base, notes: [...covered, ...missing(pools.filter((p) => !p.have))] };
  if (!hits.length || onlyRestaurant || looks) return offerDishes(t, first!, fresh[0]!, base, pools.length > 1 ? missing(pools) : []);

  // 4. As few restaurants as possible, starting with the one on the ticket. What it can't cook becomes a later order.
  let picks = split(hits, base);
  const cost = (all: typeof picks) => all.flatMap((g) => g.items).reduce((n, i) => n + i.price * i.quantity, 0);
  if (r.max_price && cost(picks) > r.max_price) {
    const cheaper = split(hits.map((p) => ({ ...p, dishes: p.dishes.toSorted((a, b) => a.price - b.price) })), base);
    if (cost(cheaper) < cost(picks)) picks = cheaper;
  }
  const limit: string[] = [];
  const here = base.ticket?.restaurant;
  const elsewhere = picks.filter((g) => g.restaurant !== here && !base.later.some((l) => l.restaurant === g.restaurant));
  if (here && elsewhere.length === picks.length && !r.settled) return askBothOrOnly(t, base, elsewhere, here, [...missing(pools.filter((p) => !p.dishes.length && !p.have)), ...covered]);

  if (r.max_price && cost(picks) > r.max_price) limit.push(`${fresh.length > 1 ? "Together they cost" : "That costs"} ${rupees(cost(picks))}, more than the ${rupees(r.max_price)} you mentioned.`);
  const goal = keepFirst(withPicks(base, picks), start.ticket?.restaurant);
  const notes = [...(NOT_NOW.test(t.scene.text) ? ["I can only order for right now, not for later."] : []), ...missing(pools.filter((p) => !p.dishes.length && !p.have)), ...covered, ...limit];
  if (goal.later.length > start.later.length) notes.push(`No single restaurant in ${first!.applied.city} sells all of that, so I made it two orders.`.replace("two", goal.later.length > 1 ? String(goal.later.length + 1) : "two"));
  else if (start.ticket && !base.ticket && r.target && goal.ticket!.restaurant !== start.ticket.restaurant) notes.push(`${start.ticket.restaurant} doesn't have that, so this one is from ${goal.ticket!.restaurant}.`);
  return { goal, notes };
}

/** Covers the wishes with as few restaurants as possible: the ticket's own first, then whoever can cook the most of the rest. */
function split(pools: readonly { wish: Wish; dishes: Found[] }[], base: Goal["goal"]): Later[] {
  const known = [base.ticket, ...base.later].flatMap((g) => (g ? [g.restaurant] : []));
  const groups: Later[] = [];
  let left = [...pools];
  while (left.length) {
    const has = (kitchen: string) => left.filter((p) => p.dishes.some((d) => d.restaurant === kitchen));
    const place = (kitchen: string) => has(kitchen).reduce((n, p) => n + p.dishes.findIndex((d) => d.restaurant === kitchen), 0);
    const kitchens = [...new Set(left.flatMap((p) => p.dishes.map((d) => d.restaurant)))];
    const best = known.find((k) => kitchens.includes(k) && !groups.some((g) => g.restaurant === k)) ?? kitchens.sort((a, b) => has(b).length - has(a).length || place(a) - place(b))[0]!;
    // "Veg hakka noodles and hakka noodles" is one dish called by two names, not two portions.
    const items: Item[] = [];
    for (const p of has(best)) {
      const item = itemFrom(p.dishes.find((d) => d.restaurant === best)!, p.wish.quantity);
      const same = items.find((i) => i.dish_id === item.dish_id);
      if (same) same.quantity = Math.max(same.quantity, item.quantity);
      else items.push(item);
    }
    groups.push({ restaurant: best, items });
    left = left.filter((p) => !p.dishes.some((d) => d.restaurant === best));
  }
  return groups;
}

/** Puts new dishes with the restaurant that cooks them. A restaurant nobody has ordered from yet gets an order of its own. */
function withPicks(base: Goal["goal"], picks: readonly Later[]): Goal["goal"] {
  const groups = [base.ticket, ...base.later].filter((g): g is Later => !!g).map((g) => ({ ...g, items: [...g.items] }));
  for (const pick of picks) {
    const group = groups.find((g) => g.restaurant === pick.restaurant);
    if (!group) groups.push({ ...pick, items: [...pick.items] });
    for (const item of group ? pick.items : []) {
      const same = group!.items.findIndex((i) => i.dish_id === item.dish_id);
      if (same < 0) group!.items.push(item);
      else group!.items[same] = { ...item, quantity: group!.items[same]!.quantity + item.quantity };
    }
  }
  return tidy(groups[0] ?? null, groups.slice(1));
}

/** The restaurant that was first stays first, also when one of its dishes was exchanged. */
function keepFirst({ ticket, later }: Goal["goal"], restaurant?: string): Goal["goal"] {
  const groups = [ticket, ...later].filter((g): g is Later => !!g);
  return tidy(null, groups.toSorted((a, b) => Number(b.restaurant === restaurant) - Number(a.restaurant === restaurant)));
}

function askOneMore(item: Item): Say {
  return {
    say: `You already have ${item.quantity} × ${item.name} on your ticket. Shall I make it ${item.quantity + 1}?`,
    meanings: [{ label: `Make it ${item.quantity + 1}`, reading: { ...EMPTY, act: "quantity", target: item.name, quantity: item.quantity + 1 } }, { label: `Keep ${item.quantity}`, reading: { ...EMPTY, act: "checkout" } }],
  };
}

/** "Chicken biryani", while the ticket has pani puri from a place that doesn't cook it. Both, or a change of mind? */
function askBothOrOnly(t: Turn, base: Goal["goal"], elsewhere: readonly Later[], here: string, notes: readonly string[]): Say {
  const items = elsewhere.flatMap((g) => g.items);
  const names = listed(items.map((i) => i.name));
  const have = listed(everything(base).map((i) => i.name));
  return {
    say: `${notes.map((n) => `${n} `).join("")}${here} doesn't have ${notes.length ? `the ${names}` : "that"}, but ${listed(elsewhere.map((g) => g.restaurant))} ${elsewhere.length > 1 ? "do" : "does"}: ${items.map((i) => `${i.name} for ${rupees(i.price)}`).join(", ")}. Do you want both, as two orders, or only the ${names}?`,
    meanings: [
      { label: `Both: ${have}, then ${names}`, reading: { ...t.reading, settled: "add" } },
      { label: `Only ${names}`, reading: { ...t.reading, settled: "instead" } },
    ],
    which: true,
  };
}

const what = (wish: Wish) => wish.name || (wish.craving ? `something ${wish.craving}` : "that");
/** Why a wish is not on the ticket. Every dish the user named is either there or in here. */
function missing(pools: readonly { wish: Wish; search: Search }[]): string[] {
  const nobody = pools.filter((p) => !p.search.hidden_for_safety.length && p.search.notes.some((n) => /^No open restaurant/.test(n)));
  const [first] = nobody;
  if (first && nobody.length > 1) {
    const rest = missing(pools.filter((p) => !nobody.includes(p)));
    return [`No open restaurant in ${first.search.applied.city} makes ${nobody.map((p) => what(p.wish)).join(" or ")} today, so those are not on your ticket.`, ...rest];
  }
  return pools.map(({ wish, search }) => {
    const hidden = search.hidden_for_safety[0];
    const why = hidden ? `${hidden.name} ${hidden.reasons.join(" and ")}` : (search.notes.find((n) => WHY_NOT.test(n))?.replace(/\.$/, "").replace("makes that today", `makes ${what(wish)} today`) ?? `I couldn't find ${what(wish)}`);
    return `${why}, so that's not on your ticket.`;
  });
}

/** Different dishes, not the same one in four sizes. When there is only one kind, one from each restaurant. */
function variety(dishes: readonly Found[]): Found[] {
  const first = (key: (d: Found) => string) => dishes.filter((d, i) => dishes.findIndex((x) => key(x) === key(d)) === i);
  const kinds = first((d) => baseDishName(d.name));
  return (kinds.length > 1 ? kinds : first((d) => d.restaurant)).slice(0, 4);
}

/** The dishes of the list on screen, when the user asked for others. */
const seenBefore = (t: Turn): ReadonlySet<string> => new Set(t.memory.more && wantsOthers(t.scene.text) ? t.memory.more.shown : []);
/** Leaves out what was shown already: first the same kinds of dishes, and when nothing else is left the same dishes. */
function unseen(dishes: readonly Found[], seen: ReadonlySet<string>): Found[] {
  const fresh = dishes.filter((d) => !seen.has(d.dish_id));
  const otherKinds = fresh.filter((d) => !seen.has(baseDishName(d.name)));
  return otherKinds.length ? otherKinds : fresh;
}

function offerDishes(t: Turn, found: Search, wish: Wish, base: Goal["goal"], allMissing: readonly string[]): Say {
  const there = new Set(everything(base).map((i) => baseDishName(i.name)));
  // Picking from the list still means "only this" or "not that one" when that is what led to the list.
  const gone = everything(now(t)).filter((i) => !everything(base).some((b) => b.dish_id === i.dish_id)).map((i) => i.dish_id);
  const seen = seenBefore(t);
  const options = variety(unseen(dishesOf(found).filter((d) => !there.has(baseDishName(d.name))), seen));
  const avoided = found.applied.avoiding_allergens;
  // Worth saying about a dish they named. In an open list it would only be noise.
  const hidden = wish.name || !found.exact_match ? found.hidden_for_safety.slice(0, 2) : [];
  const here = base.ticket?.restaurant;
  const cheapest = found.notes.find((n) => n.startsWith(CHEAPEST));
  const whyNot = found.notes.find((n) => WHY_NOT.test(n))?.replace("makes that today", wish.name ? `makes ${wish.name} today` : t.reading.cravings.length ? `makes anything ${t.reading.cravings.join(" and ")} today` : "makes that today");
  const unrelated = !hidden.length && found.notes.includes(UNRELATED);
  const why = allMissing.length ? allMissing.map((m) => `${m} `).join("") : hidden.length
    ? `I can't offer ${hidden.map((h) => `${h.name} (${h.reasons[0]})`).join(" or ")}. `
    : found.exact_match ? "" : `${whyNot ?? `I couldn't find ${wish.name ? `a ${wish.name} that suits you` : "exactly that"}.`} `;
  if (!options.length && seen.size) return { say: "That was everything I can find for that. Try a higher price, more time or another dish." };
  if (!options.length) return { say: `${why || "I couldn't find anything. "}${cheapest ? `${cheapest} ` : ""}Try a higher price, more time or another dish.` };
  const free = avoided.length ? `, all free of ${plainly(avoided)}` : "";
  const label = (d: Found) => `${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min`;
  const have = everything(base).filter((i) => t.reading.dishes.some((d) => isWished(i.name, d)));
  const already = have.length ? `You already have ${itemsIn(have)}. ` : "";
  const leaves = everything(now(t)).filter((i) => gone.includes(i.dish_id));
  const aside = leaves.length ? ` It takes the place of the ${listed(leaves.map((i) => i.name))}.` : here && options.some((d) => d.restaurant !== here) ? " Your ticket stays as it is: another restaurant means a second order." : "";
  const intro = seen.size ? "Here is more that suits you" : `${already}${why}${unrelated ? "It's a different kind of food, but this suits you" : "Here is what would work"}`;
  return {
    say: `${intro}${free}:\n${options.map((d, i) => `${i + 1}. ${label(d)}`).join("\n")}\n${options.length > 1 ? "Which one would you like?" : "Shall I add it?"}${aside}`,
    offers: options.map((d) => ({ kind: "dish", label: label(d), name: d.name, restaurant: d.restaurant, price: d.price, dish_id: d.dish_id, quantity: wish.quantity, allergens: [...d.allergens], gone })),
    which: options.length > 1,
    more: { reading: t.reading, shown: [...seen, ...options.flatMap((d) => [d.dish_id, baseDishName(d.name)])] },
  };
}

function choose(t: Turn): Move | Goal {
  const { option, quantity } = t.reading;
  const offer = t.memory.offers[(option ?? 0) - 1];
  // "The second one" with no list on screen. Show what there is instead of guessing.
  if (!t.scene.options.length) return isEmpty(now(t)) ? { say: "There's no list open right now. What would you like to eat?" } : { goal: now(t) };
  if (offer?.kind !== "dish") {
    return { say: `Which one would you like? You can say the number or the name.\n${t.scene.options.map((o, i) => `${i + 1}. ${o}`).join("\n")}`, offers: t.memory.offers, meanings: t.memory.meanings, which: true };
  }
  const base = edited(now(t), (i) => (offer.gone?.includes(i.dish_id) ? 0 : i.quantity));
  const goal = withPicks(base, [{ restaurant: offer.restaurant, items: [{ dish_id: offer.dish_id, name: offer.name, price: offer.price, quantity: quantity ?? offer.quantity, allergens: offer.allergens }] }]);
  return { goal, notes: goal.later.length > base.later.length ? [`${offer.restaurant} is another restaurant, so I made it a second order.`] : [] };
}

// ---------- changing the ticket

/** The dish they mean, wherever it is. Null when they named one that isn't there: nothing else gets changed for it. */
function itemMeant(t: Turn, exceptWords: readonly string[] = []): Item | "not there" | "several" | null {
  const items = everything(now(t));
  const named = items.find((i) => i.name === t.reading.target);
  if (named) return named;
  if (!items.length) return null;
  // No reader named it, but the words may: "cancel the pani puri" with one pani puri there.
  const said = dishWords(t.scene.text).filter((w) => isMenuWord(w) && !exceptWords.includes(w));
  const exact = items.filter((i) => said.length && isWished(i.name, { name: said.join(" "), quantity: 1 }));
  const called = exact.length || !said.length ? exact : items.filter((i) => said.every((w) => dishWords(i.name).includes(w)));
  if (called.length === 1) return called[0]!;
  if (said.length) return called.length ? "several" : "not there";
  // "Shall I swap the brownie?" "Take it off."
  const askedAbout = items.find((i) => t.memory.meanings.some((m) => m.reading.act === "remove" && m.reading.target === i.name));
  if (askedAbout && IT.test(t.scene.text)) return askedAbout;
  // "Make that two" right after a dish was added is about that dish.
  const recent = items.filter((i) => t.memory.touched.includes(i.dish_id));
  if (recent.length === 1 && IT.test(t.scene.text)) return recent[0]!;
  return items.length === 1 ? items[0]! : "several";
}
const notThere = (t: Turn): Say => ({ say: `That isn't on your ticket, so I changed nothing. You have ${itemsIn(everything(now(t)))}. What should I change?` });

function swap(t: Turn): Move | Goal {
  const r = t.reading;
  const start = now(t);
  const meant = itemMeant(t, r.dishes.flatMap((d) => dishWords(d.name)));
  if (meant === null) return find({ ...t, reading: { ...r, act: "find" } });
  if (meant === "not there") return notThere(t);
  const old = meant === "several" ? everything(start).at(-1)! : meant;
  // "Swap the dosa for a biryani and a naan": one dish goes, two come.
  if (r.dishes.length > 1) return find({ ...t, reading: { ...r, act: "find", target: old.name, settled: "add" } });
  const kitchen = [start.ticket, ...start.later].find((g) => g?.items.some((i) => i.dish_id === old.dish_id))!.restaurant;
  const spice = t.cart.items.find((i) => i.dish_id === old.dish_id)?.spice_level;

  // First at the same restaurant.
  const found = all<Search>(t, "search_restaurants")[0];
  if (!found) {
    const cravings = r.cravings.filter((c) => (c !== "mild" || spice === undefined) && c !== "cheap");
    return call("search_restaurants", {
      restaurant_name: kitchen, query: queryFor({ ...r, cravings }, r.dishes[0] ?? { name: "", quantity: 1 }),
      max_spice: r.cravings.includes("mild") && spice !== undefined ? Math.max(0, spice - 1) : undefined, max_price: r.cravings.includes("cheap") ? old.price - 1 : (r.max_price ?? undefined),
    });
  }
  const seen = seenBefore(t);
  // Never a second portion of what else is on the ticket, in another size.
  const held = everything(start).filter((i) => i.dish_id !== old.dish_id);
  const isHeld = (d: Found) => held.some((i) => baseDishName(i.name) === baseDishName(d.name) && !(r.dishes.length && i.dish_id === d.dish_id));
  const other = found.exact_match ? dishesOf(found).find((d) => !isHeld(d) && !seen.has(baseDishName(d.name)) && (baseDishName(d.name) !== baseDishName(old.name) || (r.dishes[0]?.size && d.dish_id !== old.dish_id))) : undefined;
  if (other) {
    // "Not that one" again and again never goes back to a dish they turned down.
    const more = wantsOthers(t.scene.text) ? { reading: { ...r, target: null }, shown: [...seen, baseDishName(old.name), baseDishName(other.name)] } : undefined;
    const quantity = r.dishes[0] && r.dishes[0].quantity > 1 ? r.dishes[0].quantity : old.quantity;
    return { goal: withPicks(edited(start, (i) => (i.dish_id === old.dish_id ? 0 : i.quantity)), [{ restaurant: kitchen, items: [itemFrom(other, quantity)] }]), more };
  }
  const elsewhere: Reading = { ...r, act: "find", target: old.name, settled: "add", dishes: r.dishes.map((d) => ({ ...d, quantity: Math.max(d.quantity, old.quantity) })) };
  // They named the new dish, so the old one goes and the new one comes from wherever it is cooked.
  if (r.dishes.length) return find({ ...t, reading: elsewhere, results: t.results.slice(1) });
  const better = r.cravings.map((c) => (c === "mild" ? "milder" : c === "cheap" ? "cheaper" : c)).join(", ");
  return {
    say: `${kitchen} has no other${better ? ` ${better}` : ""} dish that suits you. Shall I look at other restaurants?`,
    meanings: [{ label: "Look at other restaurants", reading: wantsOthers(t.scene.text) ? { ...EMPTY, act: "find", dishes: [], settled: "instead" } : elsewhere }, { label: `Keep the ${old.name}`, reading: { ...EMPTY, act: "checkout" } }],
  };
}

function changeQuantity(t: Turn): Move | Goal {
  const { quantity } = t.reading;
  if (quantity !== null && quantity > MAX_QUANTITY) return { say: tooMany(quantity) };
  const items = everything(now(t));
  if (quantity !== null && items.length > 1 && !t.reading.target && /\b(?:both|each|all|dono|sab)\b/i.test(t.scene.text)) return { goal: edited(now(t), () => quantity) };
  const item = itemMeant(t);
  if (!item) return { say: "Your ticket is empty, so I'm not sure what to change. What would you like to eat?" };
  if (item === "not there") return notThere(t);
  if (item === "several") return askWhichDish(quantity === null ? "Which one, and how many?" : `Which one should be ${quantity}?`, items, t.reading);
  if (quantity === null) return { say: `How many ${item.name} would you like? For example, say "make it 3".` };
  return { goal: edited(now(t), (i) => (i.dish_id === item.dish_id ? quantity : i.quantity)) };
}

const SOME_OF = /\b(?:remove|delete|take off|take|less|kam)\b.*?\b(one|two|three|\d{1,2}|ek)\b/i;
function remove(t: Turn): Move | Goal {
  const start = now(t);
  if (t.reading.settled === "instead" || (!t.reading.target && wantsAllGone(t.scene.text))) return { goal: { ticket: null, later: [] } };
  const item = itemMeant(t);
  if (!item) return { say: EMPTY_TICKET };
  if (item === "not there") return notThere(t);
  if (item === "several") return askWhichDish("Which one should I take off?", everything(start), t.reading);
  // "Remove one biryani" of three leaves two.
  const word = SOME_OF.exec(t.scene.text)?.[1]?.toLowerCase();
  const some = word ? ({ one: 1, ek: 1, two: 2, three: 3 }[word] ?? Number(word)) : 0;
  return { goal: edited(start, (i) => (i.dish_id !== item.dish_id ? i.quantity : some > 0 && some < i.quantity ? i.quantity - some : 0)) };
}

const laterInWords = (later: readonly Later[]) => later.map((g) => ` After that, a separate order from ${g.restaurant}: ${itemsIn(g.items)}, ${rupees(sum(g.items))}.`).join("");
function showCart(t: Turn): Move {
  const cart = all<CartView>(t, "view_cart")[0];
  if (!cart) return call("view_cart");
  const { later } = t.memory;
  if (!cart.items.length) return { say: later.length ? `Your ticket is empty.${laterInWords(later)} Say "show me the order preview" to go on with it.` : EMPTY_TICKET };
  return { say: `You have ${itemsIn(cart.items)} from ${cart.restaurant!.name}. Total ${rupees(cart.total)}.${laterInWords(later)} Say "show me the order preview" when you're ready.` };
}

// ---------- ordering

function confirm(t: Turn): Move | Goal {
  const placed = all<Placed>(t, "place_order")[0];
  if (placed?.order) {
    // The next order moves onto the empty ticket and gets its own preview. This yes was not for that one.
    const [next, ...rest] = t.memory.later;
    if (next) return { goal: { ticket: next, later: rest }, notes: [`${placed.message}\n\nNow the next one.`], from: null };
    return { say: `${placed.message} You can follow it here or ask me where it is.`, touched: [] };
  }
  if (placed) return { say: `${/₹[\d,]+/.exec(placed.message)?.[0] ?? "This"} is a big order, so I'm checking once more: do you want me to place it?` };
  // The panel heard a yes, but only a plain yes to a preview the user has seen may place an order.
  if (t.memory.confirmation && isYes(t.scene.text) && !t.results.length) return call("place_order", { confirmation_id: t.memory.confirmation });
  if (isEmpty(now(t)) && t.running.length) return { say: "Your order is already placed, so nothing is waiting for a yes. Name a dish or a mood if you want something more, or ask me where your order is." };
  const late = t.results.some((r) => r.name === "place_order" && r.error);
  return isEmpty(now(t)) ? { say: EMPTY_TICKET } : { goal: now(t), notes: late ? ["Something changed since I showed you this, or it was too long ago, so please look once more."] : [] };
}

function decline(t: Turn): Say {
  const start = now(t);
  if (isEmpty(start)) return { say: "No problem. Tell me when you feel like eating something." };
  const [order] = t.running;
  return { say: `${order ? `No problem, I won't place this one. Your order from ${order.restaurant.name} is still on its way.` : "No problem, nothing was ordered."} Your ticket is still here if you want to change something.` };
}

const NOT_NOW = /\b(?:tomorrow|day after|schedule|next week|kal ke liye|kal (?:subah|dopahar|shaam|raat))\b/i;
const inWords = (o: OrderView) => o.status.toLowerCase().replaceAll("_", " ");
/** "The order from Spice Point 50". With two orders from there, what is in it tells them apart. */
const orderName = (o: OrderView, all: readonly OrderView[]) => `order from ${o.restaurant.name}${all.some((x) => x !== o && x.restaurant.name === o.restaurant.name) ? ` (${itemsIn(o.items)})` : ""}`;

function track(t: Turn): Move | Goal {
  const orders = all<OrderView>(t, "track_order");
  if (!t.running.length && !isEmpty(now(t))) return { goal: now(t), notes: ["Nothing is on its way yet."] };
  const next = t.running[orders.length];
  if (next && orders.length < 3) return call("track_order", { order_id: next.order_id });
  if (!orders.length) return call("track_order");
  return { say: orders.map((o, i) => `Your ${i > 0 && orderName(o, orders) === orderName(orders[i - 1]!, orders) ? "other " : ""}${orderName(o, orders)} is ${inWords(o)}${o.minutes_left ? `, about ${o.minutes_left} minutes to go` : ""}.`).join(" ") };
}

function cancel(t: Turn): Move | Goal {
  const cancelled = all<OrderView>(t, "cancel_order")[0];
  if (cancelled) return { say: `Done, your order from ${cancelled.restaurant.name} is cancelled.` };
  const pending = everything(now(t));
  if (!t.running.length && pending.length) {
    // "Cancel the biryani" before anything was ordered means: take it off.
    if (t.reading.target || dishWords(t.scene.text).some(isMenuWord) || wantsAllGone(t.scene.text)) return remove(t);
    return {
      say: `Nothing has been ordered, so there is nothing to cancel. Your ticket has ${itemsIn(pending)}. Shall I clear it?`,
      meanings: [{ label: "Clear my ticket", reading: { ...EMPTY, act: "remove", settled: "instead" } }, { label: "Keep it", reading: { ...EMPTY, act: "checkout" } }],
    };
  }
  const about = `${t.scene.text} ${t.reading.restaurant ?? ""}`.toLowerCase();
  const said = dishWords(t.scene.text).filter(isMenuWord);
  const mentioned = t.running.filter((o) => about.includes(o.restaurant.name.toLowerCase()) || (said.length > 0 && o.items.some((i) => said.every((w) => dishWords(i.name).includes(w)))));
  // Picked from the list below: exactly those dishes.
  const picked = mentioned.filter((o) => t.memory.asked_to_cancel && itemsIn(o.items) === itemsIn(t.reading.dishes));
  const named = picked.length ? picked : mentioned;
  // Two orders with the same dishes are one choice, and the newest of them is the one that can still be stopped.
  const choices = [...new Map((named.length ? named : t.running).toReversed().map((o) => [orderName(o, t.running), o])).values()].toReversed();
  const waiting = said.length > 0 && pending.some((i) => said.every((w) => dishWords(i.name).includes(w)));
  if (!named.length && waiting) return remove(t);
  // The same dish in a placed order and on the ticket: a wrong guess can't be undone, so ask.
  if ((!named.length && (choices.length > 1 || pending.length)) || (waiting && !t.reading.restaurant) || (named.length > 1 && choices.length > 1)) {
    return {
      say: `${pending.length ? `${t.running.length > 1 ? `${t.running.length} orders are` : "One order is"} already placed, and one is still on your ticket` : "You have more than one order on its way"}. Which should I cancel?`,
      meanings: [
        ...choices.map((o): Meaning => ({ label: `The ${orderName(o, t.running)}`, reading: { ...EMPTY, act: "cancel", restaurant: o.restaurant.name, dishes: o.items.map((i) => ({ name: i.name, quantity: i.quantity })) } })),
        ...(pending.length ? [{ label: `Only what's on my ticket: ${itemsIn(pending)}`, reading: { ...EMPTY, act: "remove" as const, settled: "instead" as Manner } }] : []),
        { label: "Keep everything", reading: { ...EMPTY, act: "track" } },
      ],
      which: true, asked_to_cancel: true,
    };
  }
  const order = all<OrderView>(t, "track_order")[0];
  if (!order) return call("track_order", { order_id: (named[0] ?? t.running[0])?.order_id });
  if (!order.can_cancel) return { say: `Your order from ${order.restaurant.name} is ${inWords(order)}, so it can't be cancelled any more.` };
  if (wantsCancel(t.scene.text) || t.memory.asked_to_cancel) return call("cancel_order", { order_id: order.order_id });
  return { say: `Do you want me to cancel your order from ${order.restaurant.name}?`, asked_to_cancel: true, meanings: [{ label: "Yes, cancel it", reading: { ...EMPTY, act: "cancel", restaurant: order.restaurant.name } }, { label: "No, keep it", reading: { ...EMPTY, act: "track" } }] };
}

// ---------- talking

/** "Compare the chicken and the mutton biryani": the facts next to each other, and the choice is theirs. */
function compare(t: Turn, sides: readonly string[]): Move {
  const found = all<Search>(t, "search_restaurants");
  if (found.length < sides.length) return call("search_restaurants", { query: sides[found.length] });
  const rows = found.map((s, i) => ({ side: sides[i]!, search: s, dish: s.exact_match ? (dishesOf(s).find((d) => isWished(d.name, { name: sides[i]!, quantity: 1 })) ?? dishesOf(s)[0]) : undefined }));
  const gaps = rows.filter((r) => !r.dish).map(({ side, search }) => {
    const hidden = search.hidden_for_safety[0];
    return hidden ? `${hidden.name} is not for you: it ${hidden.reasons.join(" and ")}. ` : `Nobody open in ${search.applied.city} makes ${side} today. `;
  });
  const dishes = rows.flatMap((r) => (r.dish ? [r.dish] : []));
  if (!dishes.length) return { say: `${gaps.join("")}What else would you like?` };
  // They are choosing between these, so the one on the ticket makes room. Picking that very one leaves it as it is.
  const there = everything(now(t)).filter((i) => dishes.some((d) => d.dish_id === i.dish_id));
  const count = (d: Found) => there.find((i) => i.dish_id === d.dish_id)?.quantity ?? 1;
  const facts = (d: Found) => `${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min, rated ${d.rating}, spice ${d.spice_level} of 5, ${d.allergens.length ? `contains ${plainly(d.allergens)}` : "none of the allergens we track"}`;
  return {
    say: `${gaps.join("")}${dishes.length > 1 ? "Side by side" : "This is the one I can get you"}:\n${dishes.map((d, i) => `${i + 1}. ${facts(d)}`).join("\n")}\n${dishes.length > 1 ? "Which one would you like?" : "Shall I add it?"}`,
    offers: dishes.map((d) => ({ kind: "dish", label: `${d.name} from ${d.restaurant}, ${rupees(d.price)}, about ${d.eta_minutes} min`, name: d.name, restaurant: d.restaurant, price: d.price, dish_id: d.dish_id, quantity: count(d), allergens: [...d.allergens], gone: there.map((i) => i.dish_id) })),
    which: dishes.length > 1,
  };
}

const CAPABLE = "I can find food that fits your diet, allergies and budget, change your ticket, place the order after your yes, and tell you where it is.";
const ABOUT_ME = /\bwhat (?:can|do) you\b|\bhelp\b|\bhow (?:does|do) (?:this|it|you|i)\b/i;
const HELLO = /^\W*(?:hi+|hello|hey|namaste|good (?:morning|afternoon|evening|night)|bye)\b/i;
/** "Does it have dairy?" is about the only dish offered, or else about the last one on the ticket. */
const IT = /\b(?:it|its|this|that|isme|is me|ismein|ye|yeh)\b/i;

/** Without a language model Genie can still note an allergy, and state the facts about a dish. */
function chat(t: Turn): Move | Goal {
  const { avoid } = t.reading;
  if (avoid.length) {
    const cart = all<CartView>(t, "view_cart")[0];
    if (!cart) return call("view_cart");
    const noted = `Noted: no ${plainly(avoid)} in this chat. Add it to your profile to keep it for good.`;
    const waiting = t.memory.later.flatMap((g) => g.items).find((i) => i.allergens.some((a) => avoid.includes(a)));
    if (!cart.problems.length && waiting) return { say: `${noted} The ${waiting.name} in your next order contains ${plainly(waiting.allergens.filter((a) => avoid.includes(a)))}. Shall I swap it?`, meanings: swapOrDrop(waiting.name) };
    if (!cart.problems.length) return { say: `${noted} ${cart.items.length ? "Your ticket is fine as it is." : "What would you like to eat?"}` };
    const { say, ...rest } = ticketHasProblem(cart);
    return { say: `${noted} ${say}`, ...rest };
  }
  const fact = factAbout(t.scene.text, t.user);
  if (fact) return { say: fact };
  if (/\b(?:thanks?|thank you|great|shukriya|dhanyavaad)\b/i.test(t.scene.text)) return { say: "Happy to help. Enjoy your food!" };
  const sides = comparedIn(t.scene.text);
  if (sides.length > 1) return compare(t, sides);
  const ticket = now(t);
  const offered = t.memory.offers.length === 1 ? t.memory.offers[0]! : undefined;
  const about = asksWhatIsInIt(t.scene.text) ? dishAskedAbout(t.scene.text) : t.scene.text;
  const named = dishWords(about).filter((w) => isMenuWord(w) && !DIET_WORDS.has(w)).join(" ");
  const it = named || !IT.test(t.scene.text) ? undefined : offered?.kind === "dish" ? offered : t.cart.items.at(-1);
  const dish = named || (it ? baseDishName(it.name) : "");
  const found = all<Search>(t, "search_restaurants")[0];
  if (dish && !found) return call("search_restaurants", { query: dish });
  const hits = found?.exact_match ? dishesOf(found) : [];
  const hit = hits.find((d) => d.dish_id === it?.dish_id) ?? hits[0];
  if (hit) {
    const asked = allergensNamed(t.scene.text);
    const answer = asked.length ? `${asked.some((a) => hit.allergens.includes(a)) ? "Yes" : "No"}. ` : "";
    const facts = `${answer}${hit.name} from ${hit.restaurant} costs ${rupees(hit.price)}, has spice level ${hit.spice_level} of 5 and ${hit.allergens.length ? `contains ${plainly(hit.allergens)}` : "has none of the allergens we track"}.`;
    if (everything(ticket).some((i) => i.dish_id === hit.dish_id)) return { goal: ticket, notes: [facts] };
    return {
      say: `${facts} Shall I add it?`,
      offers: [{ kind: "dish", label: `${hit.name} from ${hit.restaurant}`, name: hit.name, restaurant: hit.restaurant, price: hit.price, dish_id: hit.dish_id, quantity: 1, allergens: [...hit.allergens] }],
    };
  }
  const refused = found?.hidden_for_safety[0];
  if (refused) return { say: `${refused.name} is not for you: it ${refused.reasons.join(" and ")}. Tell me what else you feel like and I'll find something safe.` };
  if (HELLO.test(t.scene.text) || ABOUT_ME.test(t.scene.text)) return isEmpty(ticket) ? { say: `${CAPABLE} What would you like to eat?` } : { goal: ticket, notes: [CAPABLE] };
  // Not understood. Nothing changes, and the way forward is on screen.
  if (!isEmpty(ticket)) return { goal: ticket, notes: ["I didn't quite get that, so I changed nothing."] };
  return { say: "I didn't quite get that. I'm good with food: name a dish, a mood or a price, like \"something spicy under 300\"." };
}
