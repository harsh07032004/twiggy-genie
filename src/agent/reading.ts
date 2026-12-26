import { z } from "zod";
import { ALLERGENS, type Allergen, parseAllergens } from "@/domain/diet";
import { menuSpelling } from "@/domain/menu";
import { numbersIn, parseQuery } from "@/domain/query";

/**
 * A READING is one listener's answer to "what does this message ask for?".
 * The rules and every language model fill in the same form, so their answers can be compared and put to a vote.
 */
export const ACTS = {
  find: "wants food, or one more dish: names a dish, cuisine, craving or limit, or asks for anything at all to eat",
  quantity: "change how many of a dish already on the ticket",
  swap: "replace a dish on the ticket with something else",
  remove: "take a dish off the ticket",
  choose: "picks one of the options just offered, by number, name or description",
  confirm: "a plain yes to what was just asked",
  decline: "no, or not now",
  checkout: "is done choosing and wants to see the final order",
  show_cart: "asks what is on the ticket or what it costs so far",
  track: "asks where the placed order is or when it arrives",
  cancel: "wants the placed order cancelled",
  chat: "a question about food, a greeting, thanks, or anything else",
} as const;
export type Act = keyof typeof ACTS;

export const CUISINES = ["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"] as const;
export const CRAVINGS = ["spicy", "mild", "light", "filling", "healthy", "sweet", "breakfast", "cheap", "fast"] as const;
export type Craving = (typeof CRAVINGS)[number];

export type Reading = {
  act: Act;
  dishes: { name: string; quantity: number }[];
  cuisine: (typeof CUISINES)[number] | null;
  restaurant: string | null;
  cravings: Craving[];
  max_price: number | null;
  max_minutes: number | null;
  avoid: Allergen[];
  usual: boolean;
  /** Which offered option, counted from 1. */
  option: number | null;
  /** Which dish on the ticket. */
  target: string | null;
  /** The new number of that dish, or how many of the option. */
  quantity: number | null;
  /** Set by code, never by a reader: the user already answered how to go about this. */
  settled?: "add" | "new ticket";
  /** Also set by code: Genie asked about these allergies and the user said they can eat them. */
  allow?: Allergen[];
};

export const EMPTY: Reading = {
  act: "chat", dishes: [], cuisine: null, restaurant: null, cravings: [], max_price: null, max_minutes: null, avoid: [], usual: false, option: null, target: null, quantity: null,
};

/** What a reader may know besides the message itself. */
export type Scene = {
  text: string;
  /** Genie's last reply, so "yes" and "the second one" have something to refer to. */
  lastReply: string | null;
  cart: { name: string; quantity: number }[];
  options: string[];
  /** Is there a question open that a plain yes would answer? */
  awaitingYes: boolean;
  orderRunning: boolean;
};

const lenient = {
  act: z.enum(Object.keys(ACTS) as [Act, ...Act[]]),
  dishes: z.array(z.object({ name: z.string().max(60), quantity: z.number().int().min(1).max(50).catch(1) })).max(6).catch([]),
  cuisine: z.enum(CUISINES).nullable().catch(null),
  restaurant: z.string().max(60).nullable().catch(null),
  cravings: z.array(z.string()).catch([]).transform((all) => CRAVINGS.filter((c) => all.includes(c))),
  max_price: z.number().positive().nullable().catch(null),
  max_minutes: z.number().positive().nullable().catch(null),
  avoid: z.array(z.string()).catch([]).transform((all) => ALLERGENS.filter((a) => all.includes(a))),
  usual: z.boolean().catch(false),
  option: z.number().int().positive().nullable().catch(null),
  target: z.string().max(60).nullable().catch(null),
  quantity: z.number().int().min(1).max(50).nullable().catch(null),
};
/** A model may get one field wrong; the rest of its reading still counts. Only `act` must be valid. */
export const readingSchema = z.object(lenient);

const CRAVING_FOR_CUISINE: Partial<Record<(typeof CUISINES)[number], Craving>> = { Desserts: "sweet", Healthy: "healthy" };
const VAGUE_WORDS = new Set("item option order plate portion combo surprise special usual same else other thing".split(" "));

/** Words that carry the dish itself: "2 spicy Masala Dosas (Large)" → ["masala", "dosa"]. */
export function dishWords(name: string): string[] {
  return parseQuery(name.replace(/\(.*?\)/g, " ")).terms.filter((t) => !VAGUE_WORDS.has(t) && !(CRAVINGS as readonly string[]).includes(t)).map(menuSpelling);
}

/** Words for a cuisine or a course, which people also write as if they were a dish. */
const NOT_A_DISH: Record<string, Craving | null> = { dessert: "sweet", mithai: "sweet", chinese: null, seafood: null, north: null, south: null, indian: null, street: null };

/**
 * GROUNDING: code compares every reading with what the user really wrote before it may vote. Language models
 * like to add things: "noodles" becomes "Veg Hakka Noodles", "make it two" gets a dish name. Whatever the user
 * did not say is dropped, so the panel votes on the message and not on a model's imagination.
 *
 * Allergies are the one exception: nothing here may drop one. An earlier version did, whenever the message had no
 * word like "no" or "without", and so it lost "my doctor told me to stay off milk products". The vote decides.
 */
export function ground(reading: Reading, scene: Scene): Reading {
  const restaurant = reading.restaurant && saidIn(scene.text, reading.restaurant) ? reading.restaurant : null;
  const text = (restaurant ? scene.text.toLowerCase().replace(restaurant.toLowerCase(), " ") : scene.text).toLowerCase();
  const said = new Set(dishWords(text));
  const numbers = new Set(numbersIn(text));
  const spoken = (n: number | null) => (n !== null && numbers.has(n) ? n : null);

  const cravings = new Set(reading.cravings);
  const byCuisine = reading.cuisine && CRAVING_FOR_CUISINE[reading.cuisine];
  if (byCuisine) cravings.add(byCuisine);
  // "Swap the dosa for something milder": the dosa is what they have, not what they want.
  const leaving = new Set(reading.act === "swap" && reading.target ? dishWords(reading.target) : []);
  const dishes = reading.dishes.flatMap((d) => {
    const words = dishWords(d.name).filter((w) => !leaving.has(w));
    for (const w of words) if (NOT_A_DISH[w]) cravings.add(NOT_A_DISH[w]);
    const food = words.filter((w) => !(w in NOT_A_DISH));
    const own = food.filter((w) => said.has(w));
    // Not one of its words was said: a translation ("bhuna gosht") is fine, a guess to satisfy a craving is not.
    const kept = own.length ? own : reading.cravings.length || restaurant ? [] : food;
    return kept.length ? [{ name: kept.join(" "), quantity: d.quantity }] : [];
  });
  const named = reading.target ? closest(reading.target, scene.cart.map((i) => i.name)) : null;
  return {
    ...reading,
    dishes: dishes.filter((d, i) => dishes.findIndex((x) => x.name === d.name) === i),
    cuisine: reading.cuisine && !byCuisine && reading.cuisine !== "Biryani" && reading.cuisine.toLowerCase().split(" ").some((w) => w !== "indian" && w !== "food" && text.includes(w)) ? reading.cuisine : null,
    cravings: CRAVINGS.filter((c) => cravings.has(c)),
    restaurant,
    max_price: spoken(reading.max_price),
    max_minutes: spoken(reading.max_minutes),
    option: reading.option !== null && reading.option <= scene.options.length ? reading.option : null,
    // "Two of the first" is worth saying; "one of the first" is just "the first".
    quantity: reading.act === "choose" && reading.quantity === 1 ? null : reading.quantity,
    target: named && dishWords(named).some((w) => said.has(w)) ? named : null,
  };
}
const saidIn = (text: string, name: string) => name.toLowerCase().split(/\W+/).every((w) => text.toLowerCase().includes(w));

/** The entry that shares the most words with `name`, or null when none shares any. */
export function closest(name: string, among: readonly string[]): string | null {
  const asked = dishWords(name);
  const score = (entry: string) => dishWords(entry).filter((w) => asked.includes(w)).length;
  const best = [...among].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) > 0 ? best : null;
}

/** The fields that change what happens, for each act. Only these are voted on and scored. */
export const FIELDS_FOR: Record<Act, readonly (keyof Reading)[]> = {
  find: ["dishes", "cuisine", "restaurant", "cravings", "max_price", "max_minutes", "avoid", "usual"],
  swap: ["target", "dishes", "cravings", "avoid"],
  quantity: ["target", "quantity"],
  remove: ["target"],
  choose: ["option", "quantity"],
  chat: ["avoid"],
  confirm: [], decline: [], checkout: [], show_cart: [], track: [], cancel: [],
};

/** Two readings agree on a field when these strings are equal. */
export function keyOf(reading: Reading, field: keyof Reading): string {
  const value = reading[field];
  if (field === "dishes") return reading.dishes.map((d) => `${d.quantity} ${dishWords(d.name).sort().join(" ")}`).sort().join(" + ");
  if (field === "target") return reading.target ? dishWords(reading.target).sort().join(" ") : "";
  if (Array.isArray(value)) return [...value].sort().join(" + ");
  return value === null || value === false ? "" : String(value).toLowerCase();
}

export const saysSomething = (r: Reading) =>
  r.dishes.length > 0 || r.cuisine !== null || r.restaurant !== null || r.cravings.length > 0 || r.max_price !== null || r.max_minutes !== null || r.avoid.length > 0 || r.usual;

/** Could Genie do something with this reading, without asking what it means? */
export function isActionable(r: Reading): boolean {
  if (r.act === "find") return saysSomething(r);
  if (r.act === "choose") return r.option !== null;
  if (r.act === "quantity") return r.quantity !== null;
  return r.act !== "chat" || r.avoid.length > 0;
}

const list = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A reading in plain words, for the screen and for "did you mean" questions. */
export function describe(r: Reading, scene: Scene): string {
  const target = r.target ?? scene.cart.at(-1)?.name ?? "that dish";
  const cravings = list(r.cravings);
  const dishes = list(r.dishes.map((d) => (d.quantity > 1 ? `${d.quantity} × ${d.name}` : d.name)));
  const food = [r.usual && "your usual", [cravings, dishes || (r.cuisine ? `${r.cuisine} food` : cravings ? "food" : "")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const limits = [r.restaurant && `from ${r.restaurant}`, r.max_price && `under ₹${r.max_price}`, r.max_minutes && `within ${r.max_minutes} minutes`, r.avoid.length > 0 && `without ${list(r.avoid.map((a) => a.replace("_", " ")))}`].filter(Boolean).join(", ");
  const what = food && limits ? `${food}, ${limits}` : food || (limits && `something ${limits}`);
  switch (r.act) {
    case "find": return what ? `Find ${what}` : "Find something to eat";
    case "swap": return `Swap ${target} for ${dishes || (cravings ? `something ${cravings}` : "something else")}`;
    case "quantity": return `Change ${target} to ${r.quantity ?? "another number"}`;
    case "remove": return `Take off ${target}`;
    case "choose": return r.option ? `Take ${r.quantity ? `${r.quantity} of ` : ""}option ${r.option}, ${scene.options[r.option - 1]}` : "Take one of the options";
    case "confirm": return "Yes";
    case "decline": return "No, not now";
    case "checkout": return "See the final order";
    case "show_cart": return "See the ticket";
    case "track": return "Find out where the order is";
    case "cancel": return "Cancel the placed order";
    case "chat": return r.avoid.length ? `Remember: no ${list(r.avoid.map((a) => a.replace("_", " ")))}` : "Ask or say something";
  }
}
