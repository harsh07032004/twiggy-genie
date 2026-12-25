import { type Allergen, parseAllergens } from "./diet";

/**
 * Deterministic query understanding. Assistants often paste the user's whole sentence into `query`
 * ("something spicy under 300 that arrives in 30 minutes, no peanuts"), so limits hidden in the
 * text are pulled out and enforced as real filters instead of being treated as search words.
 */
export type ParsedQuery = {
  /** Content words, singular, with Hinglish translated. */
  terms: string[];
  maxPrice: number | null;
  maxEta: number | null;
  avoid: Allergen[];
};

const HINGLISH: Record<string, string> = {
  teekha: "spicy", tikha: "spicy", teekhi: "spicy", mirchi: "spicy", chatpata: "spicy", masaledar: "spicy",
  meetha: "sweet", mithai: "sweet", halka: "light", halki: "light", murg: "chicken", murgh: "chicken", gosht: "mutton",
  anda: "egg", machli: "fish", machhli: "fish", jhinga: "prawn", chawal: "rice", shakahari: "veg", vegetarian: "veg",
  sasta: "cheap", jaldi: "fast", biriyani: "biryani", biriani: "biryani", panner: "paneer", noodle: "noodle", chowmein: "noodle",
  shrimp: "prawn", potato: "aloo", desert: "dessert", vegan: "vegan",
};

const FILLER = new Set(
  ("a an the i im am is are me my we us our you please pls want need get give order buy find show some something anything any food dish dishes meal " +
    "lunch dinner tonight today now for to of with and or in on at from that which this it can could would like have eat hungry nice good best tasty " +
    "yummy great place restaurant restaurants near nearby around arrive arrives arriving deliver delivered delivery within under below rupee rupees rs inr " +
    "one two three person people office allergic allergy free khana kuch chahiye mujhe hai ka ki ke bhai yaar order karo do de mangwao whatever they recommend").split(" "),
);

const PRICE = /(?:under|below|less than|upto|up to|within|max(?:imum)?|budget(?: of)?|cheaper than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\s*(?:min|m\b|km))|(?:₹|rs\.?)\s*(\d{2,5})\s*(?:ke andar|se kam|or less|max)?|(\d{2,5})\s*(?:rupees?|rs|bucks|₹|ke andar|se kam)/i;
const MINUTES = /(?:in|within|under|less than|below)?\s*(\d{1,3})\s*(?:-|\s)?(?:minutes?|mins?|min\b)/i;
const AVOID = /\b(?:no|without|bina|avoid|allergic to|allergy to|exclude)\s+((?:tree[ _-]?)?[a-z]+)|\b((?:tree[ _-]?)?[a-z]+)[ -]free\b/gi;

export function singular(word: string): string {
  if (word.length <= 3 || word.endsWith("ss")) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return word.replace(/s$/, "");
}

export function parseQuery(text: string): ParsedQuery {
  let rest = ` ${text.toLowerCase().normalize("NFKC")} `;

  const avoid = new Set<Allergen>();
  rest = rest.replace(AVOID, (whole, a?: string, b?: string) => {
    try {
      parseAllergens([(a ?? b)!]).forEach((x) => avoid.add(x));
      return " ";
    } catch {
      return whole;
    }
  });

  const minutes = MINUTES.exec(rest);
  if (minutes) rest = rest.replace(minutes[0], " ");
  const price = PRICE.exec(rest);
  if (price) rest = rest.replace(price[0], " ");

  const terms = rest
    .replace(/non[ -]?veg(etarian)?/g, "nonveg")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !FILLER.has(w))
    .map((w) => HINGLISH[w] ?? singular(w))
    .map((w) => HINGLISH[w] ?? w)
    .filter((w) => !FILLER.has(w) && !/^\d+$/.test(w));

  return {
    terms: [...new Set(terms)],
    maxPrice: price ? Number(price[1] ?? price[2] ?? price[3]) : null,
    maxEta: minutes ? Number(minutes[1]) : null,
    avoid: [...avoid],
  };
}
