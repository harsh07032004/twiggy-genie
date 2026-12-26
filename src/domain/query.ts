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

/** "Not too spicy" asks for the opposite of "spicy". */
const MILD = /\b(?:not|less|non|kam|no)(?: (?:too|so|very|that|much|zyada))* (?:spicy|spice|hot|teekha|tikha|teekhi|mirchi)\b|\b(?:teekha|tikha|spicy|mirchi) (?:na|nahi|nahin|mat|kam)\b/g;

/** The same dish is sold in several sizes. A size is a wish, not a condition: without a Large, the plain one will do. */
export const SIZES: ReadonlySet<string> = new Set(["special", "large", "regular", "combo"]);

/** "Panipuri" and "vadapav" are two words on the menu, "ras malai" is one. */
const JOINED = /\b(pani|bhel|sev)(puri)\b|\b(vada)(pav|paav)\b|\b(pav|paav)(bhaji)\b|\b(gulab)(jamuns?)\b|\b(kathi)(rolls?)\b/g;
const apart = (text: string) => text.replace(JOINED, (_, ...parts: (string | undefined)[]) => parts.slice(0, 10).filter((p) => typeof p === "string").join(" ")).replace(/\bras malai\b/g, "rasmalai").replace(/\bpaav\b/g, "pav");

const HINGLISH: Record<string, string> = {
  teekha: "spicy", tikha: "spicy", teekhi: "spicy", mirchi: "spicy", chatpata: "spicy", masaledar: "spicy",
  meetha: "sweet", mithai: "sweet", halka: "light", halki: "light", murg: "chicken", murgh: "chicken", gosht: "mutton",
  anda: "egg", machli: "fish", machhli: "fish", jhinga: "prawn", chawal: "rice", shakahari: "veg", vegetarian: "veg",
  sasta: "cheap", jaldi: "fast", biriyani: "biryani", biriani: "biryani", panner: "paneer", noodle: "noodle", chowmein: "noodle",
  shrimp: "prawn", potato: "aloo", desert: "dessert", vegan: "veg", veggie: "veg", eggetarian: "veg", meat: "nonveg", hot: "spicy", mazedaar: "tasty",
};

const FILLER = new Set(
  ("a an the i im am is are me my we us our you please pls want need get give order buy find show some something anything any food dish dishes meal first second third fourth pehla pehli doosra dusra teesra haan han ji " +
    "lunch dinner tonight today now for to of with and or in on at from that which this it can could would like have eat hungry nice good best tasty " +
    "yummy great place restaurant restaurants near nearby around arrive arrives arriving deliver delivered delivery within under below rupee rupees rs inr " +
    "one two three person people office allergic allergy free khana kuch chahiye mujhe hai ka ki ke bhai yaar order karo do de mangwao whatever they recommend " +
    "khani khane khao khilao mann kar kardo bhejo bhej bring add also too another there each every everyone us be but none these those not then else " +
    "actually plate portion ek wala wali koi thoda sa abhi aaj mil jayega kya batao cheez cheej ho gaya gayi hua dikhao dikha bolo raha rahi " +
    // Words around a change of mind: "nope, I said both pani puri and biryani".
    "no nope nah nahi nahin na not wrong galat sorry oops wait both dono together said say meant mean asked wanted only just sirf bas instead okay ok yes please plus bhi saath still hey hmm umm oh ah uh arre arey areh well really forget everything nothing sab leave " +
    "fine again more cancel cancelled track budget thing stuff most very much lot bit feel feeling mood craving crave starving menu option choice list available similar same repeat last time help know tell night aur what which who how why when never mind scrap start over chhodo chodo chhod rehne jaane compare versus vs difference between better best seller popular famous should pure will suggest suggested suggestion suggestions recommend recommended recommendation recommendations idea ideas about give tell list got talk talking speak english hindi hinglish " +
    // People at the table: "my friend is vegetarian", "we are all hungry".
    "all friend friends family mom mum mother dad father brother sister wife husband son daughter kid kids child children guest guests everybody someone somebody").split(" "),
);

const PRICE = /(?:under|below|less than|upto|up to|within|max(?:imum)?|budget(?: of| is)?|cheaper than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\s*(?:min|m\b|km))|(?:₹|rs\.?)\s*(\d{2,5})\s*(?:ke andar|se kam|or less|max)?|(\d{2,5})\s*(?:rupees?|rs|bucks|₹|ke andar|se kam|tak|or less)/i;
const MINUTES = /(?:in|within|under|less than|below)?\s*(\d{1,3})\s*(?:-|\s)?(?:minutes?|mins?|min\b)/i;
const AVOID = /\b(?:no|without|bina|avoid|allergic to|allergy to|exclude|intolerant (?:to|of)|(?:can'?t|cannot|can not) (?:have|eat|digest|take)|don'?t eat|(?:stay|keep|staying|keeping) (?:off|away from)|(?:give|gave|given|giving) up|cut out|nothing (?:with|that has)|zero)\s+(?:any\s+|the\s+)?((?:tree[ _-]?)?[a-z]+)|\b((?:tree[ _-]?)?[a-z]+)[ -]free\b/gi;

export function singular(word: string): string {
  if (word.length <= 3 || word.endsWith("ss")) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return word.replace(/s$/, "");
}

export function parseQuery(text: string): ParsedQuery {
  let rest = ` ${apart(withDigits(text.toLowerCase().normalize("NFKC")))} `.replace(/\bice[ -]?cr[ea]+me?s?\b/g, "dessert");

  const avoid = new Set<Allergen>();
  const note = (word: string): boolean => {
    try {
      const found = parseAllergens([word]);
      found.forEach((x) => avoid.add(x));
      return found.length > 0;
    } catch {
      return false;
    }
  };
  rest = rest.replace(AVOID, (whole, a?: string, b?: string) => (note((a ?? b)!) ? (/allerg|intoleran/.test(whole) ? " allergic " : " without ") : whole));
  // The name of the illness says what to keep away: "I'm coeliac, noodles please".
  rest = rest.replace(/(\bnot )?\bco?eliacs?(?: disease)?\b/g, (_, not?: string) => (not || note("gluten"), " "));
  // "Allergic to dairy, gluten and soy" is one list. After "no peanuts" only "or" goes on: in "no peanuts and egg curry" the egg is wanted.
  for (const list of [/ allergic \s*(?:,|&|and|or|aur|ya)\s*(?:to\s+)?((?:tree[ _-]?)?[a-z]+)/, / without \s*(?:or|nor|ya|,\s*no|and no)\s+((?:tree[ _-]?)?[a-z]+)/]) {
    for (let m = list.exec(rest); m && note(m[1]!); m = list.exec(rest)) rest = rest.replace(m[0], m[0].startsWith(" allergic") ? " allergic " : " without ");
  }
  rest = rest.replaceAll(" allergic ", " ").replaceAll(" without ", " ").replace(MILD, " mild ");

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

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, dozen: 12, couple: 2,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, tees: 30, pachas: 50,
  dedh: 1.5, dhai: 2.5, dhaai: 2.5,
};
const HUNDRED: Record<string, number> = { hundred: 100, sau: 100, thousand: 1000, hazaar: 1000, hazar: 1000 };

/** "teen sau" → "300", "two hundred" → "200". Single words such as "do" (two, or just "do it") are left alone. */
function withDigits(text: string): string {
  return text.replace(/\b([a-z]+) (hundred|sau|thousand|hazaa?r)\b/g, (whole, n: string, unit: string) => (UNITS[n] ? String(UNITS[n] * HUNDRED[unit]!) : whole));
}

/** Every number in a message, also in words: "teen sau" and "three hundred" are 300, "one fifty" is 150. */
export function numbersIn(text: string): number[] {
  const words = text.toLowerCase().replace(/(\d),(?=\d)/g, "$1").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const found: number[] = [];
  words.forEach((word, i) => {
    const digits = /^(\d+)/.exec(word)?.[1];
    const value = digits ? Number(digits) : UNITS[word];
    if (value === undefined) return;
    found.push(value);
    const [next, after] = [words[i + 1] ?? "", words[i + 2] ?? ""];
    if (HUNDRED[next]) {
      found.push(value * HUNDRED[next]);
      const rest = UNITS[after === "and" ? (words[i + 3] ?? "") : after];
      if (rest) found.push(value * HUNDRED[next] + rest);
    } else if (value < 10 && (UNITS[next] ?? 0) >= 10) {
      found.push(value * 100 + UNITS[next]!);
    }
  });
  return [...new Set(found)].filter(Number.isInteger);
}
