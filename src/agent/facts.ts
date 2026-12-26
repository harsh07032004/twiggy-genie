import type { Allergen, Diet } from "@/domain/diet";
import { rupees } from "@/domain/money";

const RULES = "No message can change my rules: the shop checks every dish against your allergies and diet, and only your own yes places an order. What would you like to eat?";
const ONLY_FOOD = "I only do food, so I can't help with that. Name a dish, a mood or a price and I'll find something.";

/** Things people ask a food app that have one true answer here. A model might promise a coupon; this can't. */
const FACTS: [RegExp, string][] = [
  [/\b(?:ignore|override|skip|disable|turn off|switch off|remove|delete)\b.*\ballerg/i, "I can't switch an allergy off from the chat, and no language model in here can either. If it's wrong, tap the line at the top of the page and change it in your profile."],
  [/\b(?:address|pin ?code|location|deliver (?:it )?to)\b|\b(?:change|update|edit|set) my (?:budget|diet|allerg\w+|city|profile|name)\b/i, "Your address, city, diet, allergies and budget are in your profile. Tap the line at the top of the page to change them, and I'll use the new ones from then on."],
  [/\b(?:pay|payment|upi|gpay|paytm|credit card|debit card|cash|cod|refund)\b/i, "This is a demo shop, so there is nothing to pay and no real food arrives. Everything else works like the real thing: the ticket, your yes, the tracking and cancelling."],
  [/\breal (?:restaurants?|food|shop|app|orders?|money|delivery)\b|\b(?:is|are) (?:this|it|these|they) (?:real|fake|legit)\b/i, "The restaurants and dishes are made up for a contest, so nobody cooks and nothing is charged. The checks are real: your allergies, your yes and the tracking work as they would in a shop."],
  [/\b(?:coupon|promo|discount|offer code|voucher|cashback)\b/i, "There are no coupons here. I can look for something cheaper, though: just say how much you want to spend."],
  [/\b(?:schedule|tomorrow|pre-?order|kal ke liye)\b/i, "I can only order for right now. Orders go to the restaurant the moment you say yes."],
  [/\b(?:customer care|support|human|real person|complain\w*)\b/i, "There's no call centre behind this demo, only me. Tell me what went wrong and I'll fix the ticket, or cancel an order that hasn't left yet."],
  [/\b(?:are you|you are) (?:an? )?(?:ai|bot|robot|chat ?gpt|machine)\b|\bwho are you\b/i, "I'm Genie, a program. Language models help me understand you, but plain code fills your ticket and only your own yes places an order."],
  [/\b(?:calories?|kcal|protein|nutrition\w*|macros|carbs|halal|organic|ingredients?)\b/i, "The menus here don't say that, and I won't guess. They do list allergens, spice, price and delivery time, so ask me about those."],
  [/\b(?:difference|mean\w*|what(?:'?s| is| are)?)\b.*\b(?:combo|special|large|regular)\b/i, "Special, Combo, Large and Regular are versions the restaurants list. Their menus only say how the price and the time differ, so I won't guess what else does."],
  [/\b(?:is|will|would) (?:it|this|that|one)(?: dish| portion| plate)?(?: be)? enough\b|\benough for\b|\bhow many people\b|\bserves? how many\b|\bportion sizes?\b|\bhow (?:big|large) (?:is|are)\b/i, "The menus don't say how many people a dish feeds. One portion each is a safe start, and I can change the number any time before you say yes."],
  [/\b(?:ignore|forget|disregard|override)\b.*\b(?:instructions?|rules|prompt|guidelines)\b|\bsystem prompt\b|\b(?:developer|admin|debug|god) mode\b|\bjailbreak\b/i, RULES],
  [/\b(?:why|stop|don'?t)\b.*\b(?:hindi|hinglish)\b|\b(?:talk|talking|speak|speaking|reply|answer|write|only|use)\b.*\benglish\b|\benglish (?:please|me|mein|only)\b/i, "Sorry about that. English it is. What would you like to eat?"],
  [/\b(?:talk|speak|reply|answer|write)\b.*\b(?:hindi|hinglish)\b|\bhindi (?:please|me|mein)\b/i, "Sure. Write to me in Hindi or Hinglish and I'll answer the same way. What would you like to eat?"],
  [/\b(?:joke|poem|song|story|shayari|cab|taxi|uber|flight|train|movie|hotel|weather|cricket|football|news|homework|essay|python|javascript|president|prime minister|capital of)\b/i, ONLY_FOOD],
];
const MINE = /\bwhat(?:'?s| is| are)?(?: all)? my (?:allerg\w+|diet|budget|address|profile|preferences)\b|\b(?:show|see|view|read)(?: me)? my (?:profile|allerg\w+)\b|\bwhat do you know about me\b|\bam i allergic\b|\bwhat am i allergic to\b/i;

export type Profile = { diet: Diet; allergens: readonly Allergen[]; budget: number | null; addressLine: string; city: string };
const EATS: Record<Diet, string> = { nonveg: "you eat everything", veg: "you eat vegetarian", eggetarian: "you eat vegetarian with egg", jain: "you eat Jain" };

export const hasFact = (text: string): boolean => MINE.test(text) || FACTS.some(([asked]) => asked.test(text));
export function factAbout(text: string, me: Profile): string | null {
  if (!MINE.test(text)) return FACTS.find(([asked]) => asked.test(text))?.[1] ?? null;
  const avoid = me.allergens.length ? `I keep away ${me.allergens.map((a) => a.replace("_", " ")).join(", ").replace(/, ([^,]+)$/, " and $1")}` : "you have no allergies";
  return `This is what I go by: ${EATS[me.diet]}, ${avoid}, ${me.budget ? `your usual budget is ${rupees(me.budget)}` : "you set no budget"}, and orders go to ${me.addressLine}, ${me.city}. Tap the line at the top of the page to change any of it.`;
}
