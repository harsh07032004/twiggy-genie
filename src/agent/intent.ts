import { parseQuery } from "@/domain/query";

/**
 * Small deterministic readers of the user's message. They decide things that must not depend on a
 * model's mood: whether "yes" really was a yes, and whether there is enough to act on at all.
 */
const YES_WORDS = new Set("yes yeah yep yup haan han haanji sure ok okay confirm confirmed perfect proceed sahi theek thik place order go ahead do kar karo".split(" "));
/** Fine next to a yes, but not a yes on their own. */
const POLITE_WORDS = new Set("ji please thanks thank you and it the my i this that hai bhai good sounds looks great now again twice total amount for".split(" "));
const STRONG_YES = /\b(yes|yeah|yep|yup|haan|han|haanji|sure|ok|okay|confirm|confirmed|perfect|proceed|sahi hai|th(?:ee|i)k hai|kar ?do|go ahead|do it|place (?:it|the|my)|order it|sounds good|looks good)\b/i;

/** True only for a plain yes. "Yes but make it two" is a change, not a confirmation. */
export function isYes(text: string): boolean {
  const words = text.toLowerCase().replace(/₹?\d[\d,]*/g, " ").split(/[^\p{L}]+/u).filter(Boolean);
  return words.length > 0 && words.length <= 12 && words.every((w) => YES_WORDS.has(w) || POLITE_WORDS.has(w)) && STRONG_YES.test(text);
}
export function isNo(text: string): boolean {
  return /^(no|nope|nah|nahi|nahin|not now|cancel that|leave it|don'?t)\b/i.test(text.trim());
}
export function wantsCancel(text: string): boolean {
  return /\b(cancel|call off|radd|don'?t want (?:it|the order|my order))\b/i.test(text);
}

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, couple: 2, double: 2,
  ek: 1, teen: 3, char: 4, paanch: 5, das: 10,
};
const NUMBER = `(\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
const asNumber = (word: string) => NUMBERS[word.toLowerCase()] ?? Number(word);

/** "make it two", "do kar do", "I want 3 of them" → a new quantity for what's already in the cart. */
export function newQuantity(text: string): number | null {
  if (/^\s*do kar ?do\b/i.test(text)) return 2;
  const m = new RegExp(`\\b(?:make (?:it|that|them)|change (?:it|that|quantity) to|i want|need)\\s+${NUMBER}(?:\\s+(?:of (?:them|it|those)|plates?|portions?))?\\s*[.!]*$|^\\s*${NUMBER}\\s+(?:kar ?do|of (?:them|those))\\b|\\b(double) it\\b`, "i").exec(text);
  const word = m?.[1] ?? m?.[2] ?? m?.[3];
  return word ? asNumber(word) : null;
}

/** "10 paneer biryanis", "chicken biryani for two" → how many to order. */
export function orderQuantity(text: string): number {
  const cleaned = text.replace(/(?:₹|rs\.?|under|below|within|in|budget(?: of)?)\s*\d+\s*(?:minutes?|mins?|rupees?)?/gi, " ").replace(/\b(?:house|junction|co|cafe|hub|point|corner|express|kitchen|darbar)\s+\d+/gi, " ");
  const people = new RegExp(`\\bfor ${NUMBER}\\b`, "i").exec(cleaned);
  const count = new RegExp(`\\b${NUMBER}\\s+(?:plates?\\s+(?:of\\s+)?)?[a-z]{3,}`, "i").exec(cleaned);
  const n = asNumber(count?.[1] ?? people?.[1] ?? "1");
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 1;
}

/** "the second one", "2", "option 3" → position in the last list shown. */
export function chosenOption(text: string): number | null {
  const ordinals = ["first", "second", "third", "fourth", "fifth"];
  const word = /\b(first|second|third|fourth|fifth)\b/i.exec(text)?.[1]?.toLowerCase();
  if (word) return ordinals.indexOf(word) + 1;
  const n = /^\s*(?:option|number|no\.?|#)?\s*([1-9])\s*[.!]?\s*$/i.exec(text)?.[1];
  return n ? Number(n) : null;
}

export type Gate = { decision: "act" | "ask" | "confirm"; reason: string };

/**
 * ASK OR ACT
 *
 * "ask" takes the cart and order tools away for this turn, so the model can look things up but can
 * only finish by asking. It triggers when the message has nothing to act on: no dish, cuisine,
 * craving or limit, and nothing earlier that "it" could mean. The model may still choose to ask in
 * other cases; this gate only makes sure it can never guess in the hopeless ones.
 */
export function askOrAct(text: string, state: { cartIsEmpty: boolean; hasHistory: boolean; pendingConfirmation: boolean; hasPastOrders?: boolean }): Gate {
  if (state.hasPastOrders && /\b(usual|last time)\b/i.test(text)) return { decision: "act", reason: "\"The usual\" is known from past orders." };
  if (state.pendingConfirmation && isYes(text)) return { decision: "confirm", reason: "The user said yes to the preview." };
  const refersBack = newQuantity(text) !== null || /\b(it|that|them|those|same|swap|replace|instead|remove)\b/i.test(text);
  const parsed = parseQuery(text);
  const hasSubject = parsed.terms.some((t) => !/^(make|same|swap|replace|again|usual|surprise|double|thing|stuff|hello|hey|thank|yes|sure|okay|confirm|maybe|idea|suggest|suggestion|people|friend|family|plate)$/.test(t));

  if (state.hasHistory || !state.cartIsEmpty) return { decision: "act", reason: "Earlier messages or the cart give this request a meaning." };
  if (refersBack && !hasSubject) return { decision: "ask", reason: "It refers to something, but the cart is empty and nothing was discussed yet." };
  if (newQuantity(text) !== null) return { decision: "ask", reason: "It changes a quantity, but the cart is empty." };
  if (!hasSubject && parsed.maxPrice === null && parsed.maxEta === null) return { decision: "ask", reason: "It names no dish, cuisine, craving or limit." };
  return { decision: "act", reason: "The request says enough to search." };
}
