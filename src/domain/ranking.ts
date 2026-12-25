import type { VegType } from "./diet";
import { singular } from "./query";

/**
 * SEARCH ENSEMBLE
 *
 * 1. Gate: does the dish match EVERY word asked for? "chicken biryani" must never return paneer biryani.
 *    A word can match by spelling, by a small typo, or by meaning ("light", "sweet", "breakfast").
 * 2. Rank: several simple rankers each order the matches by one thing they understand.
 * 3. Fuse: Reciprocal Rank Fusion adds up weight / (K + rank). It only uses positions, so we never
 *    have to compare a price with a rating, and no single ranker can dominate the result.
 */
export type Candidate = {
  dishId: string;
  dishName: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  price: number;
  dishRating: number;
  cuisine: string;
  restaurantRating: number;
  eta: number;
};

export type RankContext = {
  terms: readonly string[];
  /** How often the user ordered this kind of dish or cuisine before (preference memory). */
  taste?: ReadonlyMap<string, number>;
  /** Hour of day in India, used only when the request is vague. */
  hour?: number;
};

type Predicate = (c: Candidate) => boolean;
const cuisineIs = (...names: string[]): Predicate => (c) => names.includes(c.cuisine);

const CONCEPTS: Record<string, Predicate> = {
  spicy: (c) => c.spiceLevel >= 3,
  hot: (c) => c.spiceLevel >= 3,
  mild: (c) => c.spiceLevel <= 1,
  light: (c) => c.spiceLevel <= 2 && (c.cuisine === "Healthy" || /idli|upma|khichdi|salad|chaat|jeera rice|lemon rice/i.test(c.dishName)),
  healthy: cuisineIs("Healthy"),
  sweet: cuisineIs("Desserts"),
  dessert: cuisineIs("Desserts"),
  snack: cuisineIs("Street Food"),
  street: cuisineIs("Street Food"),
  breakfast: (c) => c.cuisine === "South Indian" || /paratha/i.test(c.dishName),
  seafood: cuisineIs("Seafood"),
  chinese: cuisineIs("Chinese"),
  indian: cuisineIs("North Indian", "South Indian"),
  comfort: (c) => /khichdi|dal makhani|biryani|butter/i.test(c.dishName),
  veg: (c) => c.vegType === "veg",
  nonveg: (c) => c.vegType === "nonveg",
  jain: (c) => c.jainFriendly,
  cheap: () => true,
  fast: () => true,
  quick: () => true,
};

export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => new Set(Array.from({ length: s.length + 1 }, (_, i) => ` ${s} `.slice(i, i + 3)));
  const [x, y] = [grams(a), grams(b)];
  let shared = 0;
  for (const g of x) if (y.has(g)) shared++;
  return shared / (x.size + y.size - shared);
}

const wordsOf = (c: Candidate) => `${c.dishName} ${c.cuisine}`.toLowerCase().split(/[^a-z]+/).filter(Boolean).map(singular);

/** 1 = exact word, 0.9 = meaning, 0.4–0.8 = typo, 0 = no match. */
export function termMatch(term: string, c: Candidate, words = wordsOf(c)): number {
  if (words.includes(term)) return 1;
  if (CONCEPTS[term]?.(c)) return 0.9;
  if (CONCEPTS[term] || term.length < 4) return 0;
  const best = Math.max(...words.map((w) => trigramSimilarity(term, w)));
  return best >= 0.4 ? Math.min(0.8, best) : 0;
}

export type Match = { candidate: Candidate; coverage: number; relevance: number };

/** Splits candidates into full matches and, when there are none, the closest partial ones. */
export function matchCandidates(candidates: readonly Candidate[], terms: readonly string[]): { exact: Match[]; closest: Match[] } {
  if (terms.length === 0) return { exact: candidates.map((candidate) => ({ candidate, coverage: 1, relevance: 1 })), closest: [] };

  const words = candidates.map(wordsOf);
  const scores = candidates.map((c, i) => terms.map((t) => termMatch(t, c, words[i])));
  // Rare words say more than common ones: missing "paneer" matters more than missing "rice".
  const idf = terms.map((_, t) => {
    const hits = scores.filter((s) => s[t]! > 0).length;
    return Math.log(1 + candidates.length / (hits + 1));
  });
  const matches = candidates.map((candidate, i): Match => {
    const s = scores[i]!;
    return {
      candidate,
      coverage: s.filter((v) => v > 0).length / terms.length,
      relevance: s.reduce((sum, v, t) => sum + v * idf[t]!, 0),
    };
  });
  const exact = matches.filter((m) => m.coverage === 1);
  return { exact, closest: exact.length ? [] : matches.filter((m) => m.coverage > 0) };
}

const RRF_K = 60;

/** Positions with ties: equal scores share a rank, so a ranker with no opinion changes nothing. */
export function rankPositions(scores: readonly number[]): number[] {
  const order = [...new Set(scores)].sort((a, b) => b - a);
  const position = new Map(order.map((s, i) => [s, i + 1]));
  return scores.map((s) => position.get(s)!);
}

export function fuse(rankings: readonly { weight: number; scores: readonly number[] }[], size: number): number[] {
  const total = new Array<number>(size).fill(0);
  for (const { weight, scores } of rankings) {
    rankPositions(scores).forEach((pos, i) => (total[i]! += weight / (RRF_K + pos)));
  }
  return total;
}

export function baseDishName(name: string): string {
  return name.replace(/\s*\((Special|Combo|Large|Regular)\)$/i, "");
}

function momentScore(c: Candidate, hour: number): number {
  const fits: Predicate =
    hour >= 5 && hour < 11 ? CONCEPTS.breakfast!
    : hour >= 11 && hour < 16 ? cuisineIs("Biryani", "North Indian", "Healthy")
    : hour >= 16 && hour < 19 ? cuisineIs("Street Food")
    : hour >= 19 && hour < 23 ? cuisineIs("North Indian", "Biryani", "Chinese", "Seafood")
    : cuisineIs("Desserts", "Street Food");
  return fits(c) ? 1 : 0;
}

export function rank(matches: readonly Match[], ctx: RankContext): Match[] {
  const cs = matches.map((m) => m.candidate);
  const vague = ctx.terms.length === 0;
  const scores = fuse(
    [
      { weight: 3, scores: matches.map((m) => Number(m.relevance.toFixed(4))) },
      { weight: 1.5, scores: cs.map((c) => Number((0.6 * c.dishRating + 0.4 * c.restaurantRating).toFixed(1))) },
      { weight: ctx.terms.some((t) => t === "fast" || t === "quick") ? 3 : 1, scores: cs.map((c) => -c.eta) },
      { weight: ctx.terms.includes("cheap") ? 3 : 0.7, scores: cs.map((c) => -c.price) },
      { weight: 1.5, scores: cs.map((c) => (ctx.taste?.get(baseDishName(c.dishName)) ?? 0) * 2 + (ctx.taste?.get(c.cuisine) ?? 0)) },
      { weight: vague ? 1.5 : 0, scores: cs.map((c) => (ctx.hour === undefined ? 0 : momentScore(c, ctx.hour))) },
    ],
    matches.length,
  );
  return matches
    .map((m, i) => ({ m, score: scores[i]! }))
    .sort((a, b) => b.score - a.score || a.m.candidate.dishId.localeCompare(b.m.candidate.dishId))
    .map(({ m }) => m);
}
