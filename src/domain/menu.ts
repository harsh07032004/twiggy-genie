import dishes from "../../data/dishes.json";
import { baseDishName } from "./diet";
import { singular } from "./query";
import { trigramSimilarity } from "./ranking";

/** The 46 kinds of dishes on Twiggy, without sizes: "Masala Dosa", "Paneer Biryani"... */
export const DISH_KINDS: readonly string[] = [...new Set(dishes.map((d) => baseDishName(baseDishName(d.name))))].sort();

const WORDS = new Set(DISH_KINDS.flatMap((name) => name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2).map(singular)));
const known = new Map<string, string>();

/** "biryanni" → "biryani". Words that look like nothing on the menu stay as they are. */
export function menuSpelling(word: string): string {
  if (WORDS.has(word) || word.length < 4) return word;
  let match = known.get(word);
  if (match === undefined) {
    const [best] = [...WORDS].map((w) => ({ w, score: trigramSimilarity(word, w) })).sort((a, b) => b.score - a.score);
    match = best && best.score >= 0.45 ? best.w : word;
    if (known.size < 5000) known.set(word, match);
  }
  return match;
}
export const isMenuWord = (word: string) => WORDS.has(menuSpelling(word));
