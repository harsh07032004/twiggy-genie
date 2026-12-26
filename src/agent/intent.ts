import { allergensNamed } from "@/domain/diet";
import { isMenuWord } from "@/domain/menu";
import { parseQuery } from "@/domain/query";

/**
 * Small deterministic readers of the user's message. They decide things that must not depend on a
 * model's mood: whether "yes" really was a yes, and whether there is enough to act on at all.
 */
const YES_WORDS = new Set("yes yeah yep yup haan han haanji sure ok okay confirm confirmed perfect proceed sahi theek thik place order go ahead do kar karo kardo krdo haa हाँ हां जी ठीक सही है कर करो दो".split(" "));
/** Fine next to a yes, but not a yes on their own. */
const POLITE_WORDS = new Set("ji please thanks thank you and it the my i this that hai bhai good sounds looks great now again twice total amount for all both dono first bhai mangwa mangwado mangwao mangao bhej bhejo bhejdo bhejna de dedo lao send one right correct so much s मंगवा मँगवा मंगा भेज ऑर्डर ये यह इसे भाई प्लीज़ धन्यवाद".split(" "));
const STRONG_YES = /\b(yes|yeah|yep|yup|haan?|han|haanji|haa|sure|ok|okay|confirm|confirmed|perfect|proceed|sahi hai|th(?:ee|i)k hai|ka?r ?do|go ahead|do it|place (?:it|the|my)|order it|sounds good|looks good)\b|हाँ|हां|ठीक है|कर दो/i;

/** True only for a plain yes. "Yes but make it two" is a change, not a confirmation. */
export function isYes(text: string): boolean {
  const words = text.toLowerCase().replace(/₹?\d[\d,]*/g, " ").split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  return words.length > 0 && words.length <= 12 && words.every((w) => YES_WORDS.has(w) || POLITE_WORDS.has(w)) && STRONG_YES.test(text);
}
/** Not a plain yes, but it has one in it: "yes, the biryani". */
export const soundsLikeYes = (text: string): boolean => STRONG_YES.test(text);
export function isNo(text: string): boolean {
  return /^(no|nope|nah|nahi|nahin|not now|cancel that|leave it|don'?t)\b|^नहीं|^(?:(?:ok|okay|actually)\W+)?(?:never ?mind|(?:forget|scrap) (?:it|that|about it|about that)|chh?odo?|rehne do|jaane do)\W*$/i.test(text.trim());
}
export function wantsCancel(text: string): boolean {
  return /\b(cancel(?:led)?|call off|radd|don'?t want (?:it|the order|my order))\b/i.test(text);
}

/**
 * HOW a wish relates to what is already on the ticket. A model hears which dishes are meant; whether they go next
 * to the old ones or in their place decides what gets thrown away, so plain code reads that.
 *   more     "add a dosa", "one more dosa": on top, even if there is one already
 *   add      "and a biryani", "I want both": next to what is there, nothing twice
 *   fix      "nope, a biryani": undo what Genie just did, then this
 *   instead  "only the biryani": the ticket becomes exactly this
 */
export type Manner = "more" | "add" | "fix" | "instead";
const FROM_ZERO = /\b(?:start (?:over|again)|new (?:order|ticket)|(?:forget|scrap) (?:that|it|all that|the rest|everything))\b/i;
/** "Forget it, surprise me": whatever comes next, the old ticket goes. */
export const startsOver = (text: string): boolean => FROM_ZERO.test(text);
const ONLY = /\b(?:only|sirf|nothing else|bas (?!itna))\b/i;
const ALSO = /\b(?:also|too|as well|along with|bhi|saath)\b/i;
/** "Aur ek dosa" is one more dosa; in "ek dosa aur ek idli" it only joins the two. */
const MORE_OF = /\b(?:add|another|more|extra|ek aur|jod do|daal do)\b|^\W*aur ek\b/i;
const AND = /^\W*(?:and|aur|plus|with|also)\b|\b(?:both|dono|together)\b/i;
const WRONG = /^\W*(?:never ?mind|chh?odo?|no+|nope|nah|nahi+n?|na|not (?:that|this|it)|wrong|galat|oops|sorry|wait|arre+|are)\b|\b(?:i|we) (?:said|meant|asked for|wanted|did ?n[o']?t (?:want|ask|say))\b|\bthat'?s (?:wrong|not)\b|\bmaine\b.*\b(?:bola|kaha|manga)|^\W*cancel (?:that|it|this)\b.*\b(?:get|give|order|bring|want|make|chahiye)\b/i;

/** Does this message want something to eat? "I can't eat dairy" alone does not, and "jain food, no dairy" does. */
export const asksForFood = (text: string): boolean =>
  !/\ballerg|\bintoleran|\b(?:can'?t|can ?not|don'?t|do not) (?:eat|have|digest|take)\b/i.test(text) || /\b(?:hungry|bhook|food|khana|eat|dinner|lunch|breakfast|meal|snack|order|find|get|show|give|want|something|kuch|surprise|suggest|recommend)\b/i.test(text.replace(/\b(?:can'?t|can ?not|don'?t|do not) (?:eat|have|digest|take)\b|\bfood allerg\w+/gi, " "));

/**
 * "I'm vegetarian today", "one of us is Jain": about a person, so it holds for the whole chat. "Something veg" is only
 * about this one dish, and in "my friend is having a veg biryani" the word belongs to the biryani.
 */
const DIET_NOUN = "(?:pure |strict(?:ly)? )?(?:veg|veg[ei]tarians?|jains?|vegans?|egg?[ei]tarians?|shakahari)";
const ABOUT_SOMEBODY = new RegExp(`\\b(?:i'?m|i am|we'?re|we are|main|mai|hum|(?:one|two|some|all|both|everyone) of us|everyone|everybody|(?:he|she)(?:'s| is)|they(?:'re| are)|my \\w+(?: \\w+)? (?:is|are|eats?))\\b[^.!?;]{0,24}?\\b${DIET_NOUN}\\b(?!\\s+(?:\\w+\\s+)?(?:biryani|dosa|thali|noodles?|rice|curry|roll|burger|pizza|manchurian|option|one))`, "i");
const NEVER_MEAT = /\b(?:i|we|he|she|they) (?:don'?t|do not|can'?t|cannot|never)(?: eat| have)?(?: any)? (?:meat|non[ -]?veg\w*)\b/i;
export const aboutSomebody = (text: string): boolean => ABOUT_SOMEBODY.test(text) || NEVER_MEAT.test(text);

/** "No peanuts, please" is an allergy and not a change of mind. */
const withoutAllergies = (text: string) => text.replace(/\b(?:no|not|without|bina) (?:any )?(\p{L}+)/giu, (whole, food: string) => (allergensNamed(food).length ? " " : whole));
export function isCorrection(text: string): boolean {
  const rest = withoutAllergies(text);
  return WRONG.test(rest) && !ALSO.test(rest) && !MORE_OF.test(rest);
}
export function mannerOf(text: string): Manner | undefined {
  if (ONLY.test(text) || startsOver(text)) return "instead";
  if (isCorrection(text)) return "fix";
  if (MORE_OF.test(text)) return "more";
  return ALSO.test(text) || AND.test(text) ? "add" : undefined;
}
/** "No biryani" right after a biryani landed on the ticket. With a comma, "no, biryani", it is a wish. */
export const NONE_OF = /^\W*(?:no|no more|without|not) (?:the |any )?(?!(?:i|we|no|not|give|get|make|want)\b)([\p{L} ]+?)(?: please)?\W*$/iu;
/** "Nope, a biryani" turns one thing down and asks for another. "No, I don't want biryani" only turns down. */
export function asksInstead(text: string): boolean {
  const rest = text.replace(/^\W*(?:(?:no+|nope|nah|nahi+n?|na)\b\W*)+/i, "");
  return isCorrection(text) && !NONE_OF.test(text) && !/\b(?:no|not|don'?t|without|nahi+n?|mat|bina)\b/i.test(rest);
}

/** "Does the vada pav have nuts?" is a question about a dish. It gets an answer, and is no allergy of its own. */
const ONLY_ASKS = /^\W*(?:ok |and |but )?(?:does|do|is|are|has|have|what|which|how|kya)\b[^.!;]*\?\s*$/i;
const WARNS = /allerg|intoleran|hospital|safe|sick|free\b|\b(?:no|not|never|without|avoid|can'?t|cannot|don'?t|bina|mat|nahi)\b/i;
export const onlyAsks = (text: string): boolean => ONLY_ASKS.test(text) && !WARNS.test(text);
export const asksWhatIsInIt = (text: string): boolean => onlyAsks(text) && allergensNamed(text).length > 0;
/** The part that names the dish: "does the egg biryani have dairy?" → "does the egg biryani". */
export const dishAskedAbout = (text: string): string => text.replace(/\b(?:have|has|contain\w*|include\w*|got|made (?:with|of))\b.*$/i, " ").replace(/\b(?:is|are) there\b.*\bin\b/i, " ");

/** "Clear my ticket", "remove everything". */
export function wantsAllGone(text: string): boolean {
  return /\b(?:remove|delete|clear|empty|cancel|take off|drop|discard)\b.*\b(?:everything|all|ticket|cart|plate|both)\b|\b(?:sab|sab kuch|saara?) (?:hata|nikal|cancel)|\bstart (?:over|again)\b/i.test(text);
}

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, couple: 2, double: 2,
  ek: 1, teen: 3, char: 4, paanch: 5, das: 10,
};
const NUMBER = `(\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
const asNumber = (word: string) => NUMBERS[word.toLowerCase()] ?? Number(word);

/** "Show me more", "something else", "not that one", "kuch aur dikhao": what is on screen wasn't it. */
export function wantsOthers(text: string): boolean {
  return (
    /^\W*(?:(?:no+|nope|nah|nahi+n?|ok|okay|actually|never ?mind|chh?odo?)\W+)*(?:(?:show|give|find|get|got|have|do you have|any|i want)\s+)*(?:me\s+)?(?:(?:some|any|a few|something|anything|kuch)\s+)?(?:more|else|others?|different|aur|another (?:option|dish|choice|kind|suggestion))(?:\s+(?:options?|dish(?:es)?|ones?|things?|choices|food|dikhao|batao|do|hai|please))*\W*$/i.test(text) && !/^\W*(?:aur|more|other)\W*$/i.test(text)
  ) || /^\W*(?:and |ok )?what else\b(?:(?: do| is| can| you| have| there| i| get)*)\W*$/i.test(text) || /^\W*(?:(?:no+|nope|nah|nahi+n?)\W+)*(?:none of (?:these|those|them)|not (?:that|this|these|those|it)(?: ones?)?|i (?:don'?t|do not) like (?:it|that|this|these|those|them)(?: ones?)?|(?:ye|yeh|wo|woh) (?:wal[aie] )?nahi+n?(?:\W+kuch (?:aur|doosra|alag)(?: do| dikhao| batao)?)?)\W*$/i.test(text);
}

const COMPARES = /\b(?:compare|vs\.?|versus|difference between|(?:which|what)(?:'?s| is| one is)? (?:better|cheaper|faster|spicier|milder))\b/i;
/** "Compare chicken biryani and mutton biryani" → the dishes, or nothing when there are fewer than two. */
export function comparedIn(text: string): string[] {
  if (!COMPARES.test(text)) return [];
  const sides = text.split(/,|\band\b|\bor\b|\baur\b|\bya\b|\bwith\b|\bto\b|\bvs\.?|\bversus\b/i).map((p) => parseQuery(p).terms.filter(isMenuWord).join(" ")).filter(Boolean);
  // "Compare chicken and mutton biryani": both are biryanis.
  const last = sides.at(-1)?.split(" ").at(-1);
  const full = sides.map((s) => (last && !s.includes(" ") && s !== last && sides.at(-1)!.includes(" ") ? `${s} ${last}` : s));
  return full.length > 1 ? full.slice(0, 3) : [];
}

/** "The cheapest of these", "sabse jaldi wala": the option with the best number printed on it. */
export function extremeOption(text: string, options: readonly string[]): number | null {
  if (options.length < 2) return null;
  const best = (number: RegExp, pick: (...n: number[]) => number) => {
    const values = options.map((o) => Number(number.exec(o)?.[1]?.replace(",", "") ?? Number.NaN));
    return values.some(Number.isNaN) ? null : values.indexOf(pick(...values)) + 1;
  };
  if (/\b(?:cheapest|cheaper (?:one|of)|least expensive|lowest price|sabse sast[aie]|sast[aie] wal[aie])\b/i.test(text)) return best(/₹([\d,]+)/, Math.min);
  if (/\b(?:most expensive|costliest|priciest|sabse meh?[ae]ng[aie])\b/i.test(text)) return best(/₹([\d,]+)/, Math.max);
  if (/\b(?:fastest|quickest|soonest|(?:faster|quicker) (?:one|of)|sabse jaldi)\b/i.test(text)) return best(/about (\d+) min/, Math.min);
  return null;
}

/** "Show me the menu", "kya milta hai": wants to look around first. */
export const wantsList = (text: string): boolean => /\bmenu\b|\bwhat(?:'?s| is| do| can| all| else)?\b.*\b(?:you have|available|i (?:get|eat|order|have)|there|on offer|good here|(?:i|we) (?:get|eat|order|have)|do you (?:recommend|suggest))\b|\b(?:recommend\w*|suggest\w*|popular|best ?sellers?|famous|trending|top rated|best (?:dish|food|thing|one)(?:es|s)?)\b|\bwhich\b.*\b(?:best|good)\b|\bkya kya\b|\bkya (?:hai|milta|milega|milta hai|khau+|khaun|mangau+)\b|\bshow me (?:options|food|dishes|everything)\b/i.test(text);
/**
 * "Can you suggest me some desserts", "any ice cream?", "which sweets do you have?": worded as a question, and still a
 * wish for food. "What goes with a biryani?" and "which of these is milder?" are real questions.
 */
const ASKS_FOR_IDEAS = /\b(?:suggest\w*|recommend\w*)\b|\b(?:can|could|would|will) you (?:please )?(?:show|find|get|give|bring|send|list)\b|^\W*(?:(?:do you|have you) (?:have|got)|got|have|any|is there|are there|(?:tell|show|give) me)\b(?!.*\b(?:in|about|with) (?:it|this|that|the)\b)|^\W*(?:what|which)\b.*\b(?:do you have|have you got|are (?:there|available)|is available|can i (?:get|have|order))\b/i;
const ABOUT_A_DISH = /\b(?:go(?:es)?|pair\w*|together) (?:well )?with\b|\bof (?:these|those|them)\b|\b(?:which|what) (?:one|is|has)\b/i;
export const asksForIdeas = (text: string): boolean => ASKS_FOR_IDEAS.test(text) && !ABOUT_A_DISH.test(text) && !asksWhatIsInIt(text) && !comparedIn(text).length;

/** Of those, the ones that want to look first. "Can you get me a dosa" is an order; "suggest me some desserts" is not. */
export const wantsToLook = (text: string): boolean => asksForIdeas(text) && !wantsSurprise(text) && !/\b(?:can|could|would|will) you (?:please )?(?:find|get|give|bring|send)\b|^\W*give me\b/i.test(text);

/** "Surprise me", "kuch bhi", "you choose": wants Genie to pick. */
export const wantsSurprise = (text: string): boolean => /\bsurprise\b|\bkuch bhi\b|\b(?:you|genie) (?:choose|pick|decide)\b|\b(?:anything|whatever)(?:'?s| is| will| you)?\b.*\b(?:fine|do|works|ok|okay|like|good)\b|^\W*(?:anything|whatever)\W*$/i.test(text);

/** "One more", "aur ek": of the dish that is there already. */
export const wantsOneMore = (text: string): boolean => /^\W*(?:(?:ok|yes|haan|and|please)\W+)*(?:(?:add|give me|i want) )?(?:one more|another(?: one)?|ek aur|aur ek|same again)(?:\s+(?:please|plate|de do|kar do|bhai))*\W*$/i.test(text);

/** "make it two", "do kar do", "I want 3 of them" → a new quantity for what's already in the cart. */
export function newQuantity(text: string): number | null {
  if (/^\s*do kar ?do\b|^\W*(?:sirf|bas) do\W*$/i.test(text)) return 2;
  // "No, 2" right after "3 × biryani".
  const instead = new RegExp(`^\\W*(?:(?:no+|nope|nahi+n?|just|only|sirf|bas|actually)[\\s,.]+)+(?:i want |make it )?${NUMBER}(?: please| only)?\\W*$`, "i").exec(text)?.[1];
  if (instead) return asNumber(instead);
  const m = new RegExp(`\\b(?:make (?:it|that|them)|change (?:it|that|quantity) to|i want|need)\\s+${NUMBER}(?:\\s+(?:of (?:them|it|those)|plates?|portions?))?\\s*[.!]*$|^\\s*${NUMBER}\\s+(?:kar ?do\\b|of (?:them|those)\\b|(?:plates?|portions?)\\W*$)|\\b(double) it\\b`, "i").exec(text);
  const word = m?.[1] ?? m?.[2] ?? m?.[3];
  return word ? asNumber(word) : null;
}

/** "10 paneer biryanis", "chicken biryani for two" → how many to order. */
export function orderQuantity(text: string): number {
  const cleaned = text.replace(/(?:₹|rs\.?|under|below|within|in|budget(?: of)?)\s*\d+\s*(?:minutes?|mins?|rupees?)?/gi, " ").replace(/\b(?:house|junction|co|cafe|hub|point|corner|express|kitchen|darbar)\s+\d+/gi, " ");
  const people = new RegExp(`\\b(?:for|there are|we are) ${NUMBER}\\b`, "i").exec(cleaned);
  const count = new RegExp(`\\b${NUMBER}\\s+(?:plates?\\s+(?:of\\s+)?)?(?!of us)[a-z]{3,}|^\\s*(do)\\s+(?!you|it|we|kar)[a-z]{3,}`, "i").exec(cleaned);
  const n = count?.[2] ? 2 : asNumber(count?.[1] ?? people?.[1] ?? "1");
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : 1;
}

/** "the second one", "2", "option 3" → position in the last list shown. */
export function chosenOption(text: string): number | null {
  const ordinals = ["first", "second", "third", "fourth", "fifth"];
  const word = /\b(first|second|third|fourth|fifth)\b/i.exec(text)?.[1]?.toLowerCase();
  if (word) return ordinals.indexOf(word) + 1;
  const hindi = /\b(pehl|doosr|dusr|teesr|tisr)[aie]\b/i.exec(text)?.[1]?.toLowerCase();
  if (hindi) return hindi === "pehl" ? 1 : /^d/.test(hindi) ? 2 : 3;
  const n = /^\s*(?:option|number|no\.?|#)?\s*([1-9])\s*(?:please)?[.!)]?\s*$/i.exec(text)?.[1];
  return n ? Number(n) : null;
}
