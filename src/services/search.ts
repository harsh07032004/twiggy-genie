import { and, eq, gte, like, lte } from "drizzle-orm";
import { type DishRow, dishes, orders, type RestaurantRow, restaurants, type UserRow } from "@/db/schema";
import { type Allergen, baseDishName, type Diet, dietSaid, stricter } from "@/domain/diet";
import { DomainError } from "@/domain/errors";
import { distanceKm, etaMinutes, travelMinutes } from "@/domain/geo";
import { parseQuery, SIZES } from "@/domain/query";
import { type Candidate, matchCandidates, rank, trigramSimilarity } from "@/domain/ranking";
import { reasonsFor, vetoesFor } from "@/domain/safety";
import { summarise } from "@/domain/untrusted";
import { type Ctx, hourInIndia, loadUser } from "./context";

export type SearchInput = {
  query?: string;
  restaurant_name?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  include_closed?: boolean;
  limit?: number;
};

/** How the notes begin that say why there was no match. Genie repeats them to the user. */
export const WHY_NOT = /^(?:The cheapest match|The quickest match|No open restaurant)/;
/** Nothing on the list has to do with what was asked. Saying "here is what would work" would be a lie. */
export const UNRELATED = "Nothing here is like what was asked for. These are other dishes that suit the user: say so, and ask before adding one.";
export const CHEAPEST = "The cheapest dish that is safe for you";
const USUAL = /\b(?:the |my |your )?usual\b|\bsame as (?:last time|before)\b|\bhamesha wal[ai]\b/i;

type Row = { dish: DishRow; restaurant: RestaurantRow };

export function dishView(dish: DishRow, eta: number) {
  return {
    dish_id: dish.id,
    name: dish.name,
    price: dish.price,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    rating: dish.rating,
    eta_minutes: eta,
  };
}

export function restaurantView(r: RestaurantRow, user: UserRow) {
  return {
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    is_open: r.isOpen,
    open_hours: r.openHours,
    price_band: r.priceBand,
    distance_km: Number(distanceKm(r, user).toFixed(1)),
    travel_minutes: travelMinutes(r, user),
    /** Written by us from typed fields. The vendor's own description is never passed on. */
    summary: summarise(r),
  };
}

/** Preference memory: what this user ordered before, by dish and by cuisine. */
export async function tasteOf(ctx: Ctx, userId: string): Promise<Map<string, number>> {
  const past = await ctx.db
    .select({ items: orders.items, cuisine: restaurants.cuisine, cancelledAt: orders.cancelledAt })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId))
    .limit(50);
  const taste = new Map<string, number>();
  const bump = (key: string) => taste.set(key, (taste.get(key) ?? 0) + 1);
  for (const order of past) {
    if (order.cancelledAt) continue;
    bump(order.cuisine);
    order.items.forEach((item) => bump(baseDishName(item.name)));
  }
  return taste;
}

/** "Did you mean": rare words count for more, so the 7 in "Spice House 7" beats the common "House". */
function nearestRestaurants(name: string, all: readonly RestaurantRow[]) {
  const wordsIn = (text: string) => new Set(text.toLowerCase().split(/\W+/).filter(Boolean));
  const names = all.map((r) => wordsIn(r.name));
  const rarity = (word: string) => Math.log(1 + all.length / (1 + names.filter((n) => n.has(word)).length));
  const sum = (words: Iterable<string>) => [...words].reduce((total, w) => total + rarity(w), 0);
  const asked = wordsIn(name);
  return all
    .map((r, i) => {
      const shared = sum([...names[i]!].filter((w) => asked.has(w))) / sum(new Set([...names[i]!, ...asked]));
      return { r, score: shared + 0.5 * trigramSimilarity(name.toLowerCase(), r.name.toLowerCase()) };
    })
    .filter((x) => x.score > 0.2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ r }) => ({ restaurant_id: r.id, name: r.name, cuisine: r.cuisine, is_open: r.isOpen }));
}

/** `alsoFor` is a guest in a group order: results must suit their diet as well as the host's. */
export async function searchRestaurants(ctx: Ctx, userId: string, input: SearchInput, alsoFor?: { diet: Diet }) {
  const [user, taste] = await Promise.all([loadUser(ctx, userId), tasteOf(ctx, userId)]);
  const wantsUsual = USUAL.test(input.query ?? "");
  const parsed = parseQuery((input.query ?? "").replace(USUAL, " "));
  const notes: string[] = [];

  // The tightest limit wins, whether it came as a parameter, inside the text, or from the profile.
  const smallest = (...values: (number | null | undefined)[]) => {
    const set = values.filter((v): v is number => v != null);
    return set.length ? Math.min(...set) : null;
  };
  const askedPrice = smallest(input.max_price, parsed.maxPrice);
  const maxPrice = askedPrice ?? user.budget;
  if (askedPrice === null && user.budget !== null) notes.push(`Only showing dishes within your default budget of ₹${user.budget}.`);
  const maxEta = smallest(input.max_eta_minutes, parsed.maxEta);
  // "Something vegetarian" is a rule for this search, also for somebody who eats everything.
  const said = dietSaid(input.query ?? "");
  const diet = stricter(user.diet, said?.diet);
  const allergens: Allergen[] = [...new Set([...user.allergens, ...parsed.avoid, ...(said?.avoid ?? [])])];
  const limit = input.limit ?? 5;

  const cityRestaurants = await ctx.db.select().from(restaurants).where(eq(restaurants.city, user.city));

  let onlyRestaurant: RestaurantRow | undefined;
  const wanted = input.restaurant_name ?? cityRestaurants.find((r) => (input.query ?? "").toLowerCase().includes(r.name.toLowerCase()))?.name;
  if (wanted) {
    onlyRestaurant = cityRestaurants.find((r) => r.name.toLowerCase() === wanted.trim().toLowerCase());
    if (!onlyRestaurant) {
      return {
        applied: { city: user.city, diet, avoiding_allergens: allergens, max_price: maxPrice, max_eta_minutes: maxEta },
        exact_match: false,
        total_matching_dishes: 0,
        restaurants: [],
        did_you_mean: nearestRestaurants(wanted, cityRestaurants),
        hidden_for_safety: [],
        notes: [`There is no restaurant called "${wanted.slice(0, 60)}" in ${user.city}. Ask the user before switching to another one.`],
      };
    }
  }

  const rows: Row[] = await ctx.db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(
      and(
        eq(restaurants.city, user.city),
        input.include_closed ? undefined : eq(restaurants.isOpen, true),
        onlyRestaurant ? eq(restaurants.id, onlyRestaurant.id) : undefined,
        input.cuisine ? like(restaurants.cuisine, input.cuisine.replace(/[%_\\]/g, "")) : undefined,
        input.veg_only ? eq(dishes.vegType, "veg") : undefined,
        maxPrice !== null ? lte(dishes.price, maxPrice) : undefined,
        input.min_rating !== undefined ? gte(restaurants.rating, input.min_rating) : undefined,
        input.min_spice !== undefined ? gte(dishes.spiceLevel, input.min_spice) : undefined,
        input.max_spice !== undefined ? lte(dishes.spiceLevel, input.max_spice) : undefined,
      ),
    );

  const toCandidate = ({ dish, restaurant }: Row): Candidate => ({
    dishId: dish.id, dishName: dish.name, vegType: dish.vegType, jainFriendly: dish.jainFriendly, spiceLevel: dish.spiceLevel, price: dish.price, dishRating: dish.rating,
    cuisine: restaurant.cuisine, restaurantRating: restaurant.rating, eta: etaMinutes([dish.prepMinutes], travelMinutes(restaurant, user)),
  });
  const byId = new Map<string, Row & { eta: number }>();
  const candidates: Candidate[] = [];
  for (const row of rows) {
    const candidate = toCandidate(row);
    if (maxEta !== null && candidate.eta > maxEta) continue;
    if (wantsUsual && !taste.has(baseDishName(row.dish.name))) continue;
    byId.set(row.dish.id, { ...row, eta: candidate.eta });
    candidates.push(candidate);
  }

  const vetoes = new Map(candidates.map((c) => [c.dishId, vetoesFor(byId.get(c.dishId)!.dish, { diet, allergens }).concat(alsoFor ? vetoesFor(byId.get(c.dishId)!.dish, { diet: alsoFor.diet, allergens: [] }) : [])]));
  const safe = candidates.filter((c) => vetoes.get(c.dishId)!.length === 0);

  // What the user asked for but can't have, so the assistant can say why instead of "not found".
  let terms = onlyRestaurant && !input.restaurant_name ? [] : parsed.terms;
  // "Pani puri special": the special one where it exists, otherwise any pani puri.
  const plain = terms.filter((t) => !SIZES.has(t));
  if (plain.length && plain.length < terms.length && !matchCandidates(safe, terms).exact.length) {
    if (matchCandidates(safe, plain).exact.length) notes.push(`There is no "${terms.filter((t) => SIZES.has(t)).join(" ")}" size of that here, so these are the others.`);
    terms = plain;
  }
  const hidden = new Map<string, Set<string>>();
  let wantedSpice: number | null = null;
  if (terms.length || input.cuisine) {
    const { exact } = matchCandidates(candidates.filter((c) => vetoes.get(c.dishId)!.length > 0), terms);
    if (exact.length) wantedSpice = exact.reduce((sum, m) => sum + m.candidate.spiceLevel, 0) / exact.length;
    for (const { candidate } of exact) {
      const name = baseDishName(candidate.dishName);
      const reasons = hidden.get(name) ?? new Set();
      reasonsFor(vetoes.get(candidate.dishId)!).forEach((r) => reasons.add(r));
      hidden.set(name, reasons);
    }
  }

  const { exact, closest } = matchCandidates(safe, terms);
  if (!exact.length && !hidden.size && parsed.terms.length && !onlyRestaurant && !wantsUsual) {
    // Is it too expensive, too slow, or does nobody here make it? Look again without the limits.
    const open = await ctx.db.select({ dish: dishes, restaurant: restaurants }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)));
    const anywhere = matchCandidates(open.filter(({ dish }) => vetoesFor(dish, { diet, allergens }).length === 0).map(toCandidate), terms).exact.map((m) => m.candidate);
    const cheapest = anywhere.toSorted((a, b) => a.price - b.price)[0];
    const quickest = anywhere.toSorted((a, b) => a.eta - b.eta)[0];
    if (!cheapest || !quickest) notes.push(`No open restaurant in ${user.city} makes that today.`);
    else if (maxPrice !== null && cheapest.price > maxPrice) notes.push(`The cheapest match in ${user.city} is ${baseDishName(cheapest.dishName)} at ₹${cheapest.price}, over your ₹${maxPrice} limit.`);
    else if (maxEta !== null && quickest.eta > maxEta) notes.push(`The quickest match in ${user.city} is ${baseDishName(quickest.dishName)} in ${quickest.eta} minutes, and you asked for ${maxEta}.`);
  }
  if (wantsUsual) notes.push(exact.length ? "These are dishes the user ordered before." : "The user has no past order that fits. Ask what they'd like.");
  // Not one word matches a safe dish: offer what suits the same limits, closest in spice to what they wanted.
  const anythingSafe = () => safe.map((candidate) => ({ candidate, coverage: 0, relevance: wantedSpice === null ? 0 : -Math.abs(candidate.spiceLevel - wantedSpice) }));
  const alternatives = exact.length ? [] : closest.length || wantsUsual ? closest : anythingSafe();
  const similar = !exact.length && closest.length > 0;
  const ranked = rank(exact.length ? exact : alternatives, { terms, taste, hour: hourInIndia(ctx.now()) });
  if (!exact.length && alternatives.length) notes.push(similar ? "Nothing matches the whole request. These are the closest safe alternatives: say so, and ask before adding one." : UNRELATED);
  if (!exact.length && !alternatives.length) notes.push(`No safe dish matches these limits. Tell the user, and offer to relax the price, time or dish.${input.cuisine ? " Searching again without the cuisine may find alternatives." : ""}`);

  if (!ranked.length && maxPrice !== null && !onlyRestaurant) {
    const open = await ctx.db
      .select({ dish: dishes })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)))
      .orderBy(dishes.price, dishes.id);
    const cheapest = open.find(({ dish }) => vetoesFor(dish, { diet, allergens }).length === 0)?.dish;
    if (cheapest && cheapest.price > maxPrice) notes.push(`${CHEAPEST} in ${user.city} is ${baseDishName(cheapest.name)} at ₹${cheapest.price}.`);
  }

  const groups = new Map<string, { row: Row; dishes: ReturnType<typeof dishView>[] }>();
  for (const { candidate } of ranked) {
    const row = byId.get(candidate.dishId)!;
    const group = groups.get(row.restaurant.id);
    if (!group && groups.size >= limit) continue;
    const list = group?.dishes ?? [];
    if (!group) groups.set(row.restaurant.id, { row, dishes: list });
    if (list.length < (onlyRestaurant ? 10 : 4)) list.push(dishView(row.dish, row.eta));
  }

  return {
    applied: { city: user.city, diet, avoiding_allergens: allergens, max_price: maxPrice, max_eta_minutes: maxEta },
    exact_match: exact.length > 0,
    total_matching_dishes: exact.length,
    restaurants: [...groups.values()].map(({ row, dishes: list }) => ({ ...restaurantView(row.restaurant, user), dishes: list })),
    did_you_mean: [],
    hidden_for_safety: [...hidden].slice(0, 8).map(([name, reasons]) => ({ name, reasons: [...reasons] })),
    notes,
  };
}

export async function getMenu(ctx: Ctx, userId: string, restaurantId: string) {
  const user = await loadUser(ctx, userId);
  const [restaurant] = await ctx.db.select().from(restaurants).where(eq(restaurants.id, restaurantId.trim().toUpperCase()));
  if (!restaurant) throw new DomainError("NOT_FOUND", `There is no restaurant with id ${restaurantId.slice(0, 20)}.`);
  const rows = await ctx.db.select().from(dishes).where(eq(dishes.restaurantId, restaurant.id)).orderBy(dishes.id);

  const travel = travelMinutes(restaurant, user);
  const judged = rows.map((dish) => ({ dish, vetoes: vetoesFor(dish, user) }));
  const notes: string[] = [];
  if (!restaurant.isOpen) notes.push("This restaurant is closed and can't take orders right now.");
  if (restaurant.city !== user.city) notes.push(`This restaurant is in ${restaurant.city} and can't deliver to ${user.city}.`);
  return {
    restaurant: restaurantView(restaurant, user),
    dishes: judged.filter((j) => j.vetoes.length === 0).map((j) => dishView(j.dish, etaMinutes([j.dish.prepMinutes], travel))),
    not_suitable_for_you: judged
      .filter((j) => j.vetoes.length > 0)
      .map((j) => ({ dish_id: j.dish.id, name: j.dish.name, reasons: reasonsFor(j.vetoes) })),
    notes,
  };
}
