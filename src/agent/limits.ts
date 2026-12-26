import { type Allergen, allergensNamed, type DietSaid } from "@/domain/diet";
import { isMenuWord } from "@/domain/menu";
import { MAX_QUANTITY } from "@/services/cart";

/**
 * What Genie has to turn down before it plans anything. A reader hears "I'm allergic to fish" as a wish for fish,
 * because the form has no place for an allergy the menus don't label. So plain code looks for it first.
 */
const MEAT = /^(?:sea ?food|fish(?:es)?|machh?li|chicken|murgh?|poultry|mutton|gosht|lamb|beef|pork|(?:red |any )?meat|keema)$/;
/** Foods people are often allergic to and no menu here labels. */
const UNLABELLED = "sesame|til|mustard|sarson|mushrooms?|onions?|pyaa?z|garlic|lehsun|coconut|nariyal|corn|maize|tomato(?:es)?|tamatar|brinjal|eggplant|baingan|aubergine|potato(?:es)?|aloo|chickpeas?|chana|besan|lentils?|dal|pulses|legumes|rajma|chill?i(?:es)?|capsicum|banana|mango|kiwi|pineapple|strawberr(?:y|ies)|citrus|lemon|cinnamon|turmeric|haldi|cumin|jeera|coriander|ginger|adrak|msg|ajinomoto|sulph?ites?|yeast|rice|oats|celery|lupin";
const FOOD = `sea ?food|fish|machh?li|chicken|murgh?|poultry|mutton|gosht|lamb|beef|pork|meat|keema|${UNLABELLED}`;
const KNOWN = new RegExp(`^(?:${FOOD})$`);
const NOT_ALLERGIC = /\b(?:not|never|no longer|isn'?t|aren'?t|ain'?t) (?:really |actually )?allergic\b|\bam i allergic\b/i;
/** "Allergic to fish and milk", up to where the next sentence begins. */
const TO = /\b(?:allergic|allergy|allergies|intolerant|intolerance|reaction)\s+(?:to|of|from)\s+([^.;:!?\n]+)/gi;
/** "Fish allergy", "fish se allergy hai". An unknown word in front of "allergy" is rarely a food, so only known ones count. */
const BEFORE = new RegExp(`\\b(${FOOD})\\s+(?:se\\s+)?(?:allerg(?:y|ies|ic)|intoleran(?:t|ce))\\b`, "gi");
const CANT_EAT = new RegExp(`\\b(?:can'?t|cannot|can not|don'?t|do not|doesn'?t|never)\\s+(?:eat|have|digest|tolerate)\\s+(?:any\\s+)?(${FOOD.replace("|meat", "")})\\b`, "gi");
const NEXT_SENTENCE = /\b(?:so|but|please|pls|plz|get|give|show|find|order|want|need|i|we|he|she|they|my|what|which|can|could|is|hai|hoon|hu|just|only|something|anything (?:else|good)|suggest|recommend|make|add|then|will|would|for|because|since|if|though|today)\b.*$/i;
const FILLER = /\b(?:a|an|all|any|every|kinds?|types?|sorts?|of|the|products?|foods?|items?|things?|stuff|it|that|this|these|those|them|anything|everything|nothing|something|very|raw|fresh|cooked)\b/gi;

export type Unchecked = { foods: string[]; avoid: Allergen[]; meat: boolean };

/** Allergies in the message to foods that no menu here labels, or null. Allergens we do track are in `avoid`. */
export function uncheckedAllergy(message: string): Unchecked | null {
  const text = message.replace(NOT_ALLERGIC, " ");
  const foods = new Set<string>();
  const avoid = new Set<Allergen>();
  for (const [, list] of text.matchAll(TO)) {
    // The first food after "allergic to" counts whatever it is. After a comma a wish may follow: "allergic to nuts, biryani please".
    list!.split(/,|&|\/|\b(?:and|or|aur|ya|plus|also)\b/i).forEach((piece, i) => {
      const food = piece.replace(NEXT_SENTENCE, "").replace(FILLER, " ").replace(/[^\p{L}\p{M} -]/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
      const tracked = allergensNamed(food);
      if (tracked.length) tracked.forEach((a) => avoid.add(a));
      else if (food && (i === 0 || KNOWN.test(food))) foods.add(food.split(" ").slice(0, 3).join(" "));
    });
  }
  for (const pattern of [BEFORE, CANT_EAT]) for (const [, food] of text.matchAll(pattern)) foods.add(food!.toLowerCase());
  if (!foods.size) return null;
  if ([...foods].some((f) => /^sea ?food$/.test(f))) avoid.add("shellfish");
  return { foods: [...foods], avoid: [...avoid], meat: [...foods].some((f) => MEAT.test(f)) };
}

/** Fish and meat can be kept away after all: with a diet that has neither. */
export const WITHOUT_MEAT: DietSaid = { diet: "eggetarian", word: "eggetarian", avoid: [] };

export function sayUnchecked({ foods, avoid, meat }: Unchecked): string {
  const listed = foods.join(" and ");
  const noted = avoid.length ? ` I am keeping ${avoid.map((a) => a.replace("_", " ")).join(" and ")} away.` : "";
  const rest = foods.filter((f) => !MEAT.test(f));
  const warning = `The menus here don't list ${(meat ? rest : foods).join(" or ")}, so I can't check for it and I can't promise that a dish is safe for you. Please ask the restaurant before you eat.`;
  if (!meat) return `${warning}${noted} I haven't added or ordered anything for this message.`;
  return `Because of your ${listed} allergy I'm leaving out all meat and fish until you start a new chat: the menus don't label them one by one.${noted}${rest.length ? ` ${warning}` : ""} I haven't added or ordered anything for this message. What would you like instead?`;
}

const LATER = /\b(?:at|by|around|after|before)\s+\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|baje|o'?clock)\b|\b\d{1,2}\s*baje\b|\b(?:tomorrow|day after|schedule|pre-?order|next week|kal ke liye|kal (?:subah|dopahar|shaam|raat))\b/i;
/** "60 pani puri": a number of plates, not a price. */
const PLATES = /(?:^\W*|\b(?:get|give|order|want|need|me|bring|send|add|and|aur|us)\s+)(\d{2,5})\s+(?:x\s+|plates?\s+(?:of\s+)?)?([a-z]+)/gi;

/** A wish the shop can't fill as it was said. Doing half of it without a word would be worse than saying so. */
export function cantDo(text: string): string | null {
  for (const [, count, word] of text.matchAll(PLATES)) {
    if (Number(count) > MAX_QUANTITY && isMenuWord(word!.toLowerCase())) return tooMany(Number(count));
  }
  return LATER.test(text) ? "I can only order for right now, not for later, so I haven't changed anything. Tell me what you'd like now, or come back when you're hungry." : null;
}
export const tooMany = (count: number): string => `${count} is more than one order can hold: the limit is ${MAX_QUANTITY} of a dish. I changed nothing. How many up to ${MAX_QUANTITY} would you like?`;
