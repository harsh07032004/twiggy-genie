import { DomainError } from "./errors";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

/** The complete allergen vocabulary of the dataset. We can only promise safety for these. */
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** Everyday words → allergens we track. "nuts" is ambiguous, so it means both kinds: safer to over-block. */
const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"], doodh: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"],
  peanut: ["peanut"], groundnut: ["peanut"], mungfali: ["peanut"], moongfali: ["peanut"],
  tree_nut: ["tree_nut"], cashew: ["tree_nut"], kaju: ["tree_nut"], almond: ["tree_nut"], badam: ["tree_nut"],
  walnut: ["tree_nut"], pistachio: ["tree_nut"], pista: ["tree_nut"], hazelnut: ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], jhinga: ["shellfish"],
};

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg", vegetarian: "veg", "pure veg": "veg", shakahari: "veg",
  jain: "jain",
  egg: "eggetarian", eggetarian: "eggetarian", eggitarian: "eggetarian", ovo: "eggetarian",
  nonveg: "nonveg", "non veg": "nonveg", "non vegetarian": "nonveg", nonvegetarian: "nonveg", omnivore: "nonveg",
};

const clean = (value: string) => value.trim().toLowerCase().replace(/[\s_-]+/g, " ");

export function parseDiet(value: string): Diet {
  const diet = DIET_ALIASES[clean(value)];
  if (!diet) throw new DomainError("INVALID_INPUT", `Unknown diet "${value}". Use one of: ${DIETS.join(", ")}.`);
  return diet;
}

/**
 * Turns free-form allergen names into the ones we track. An allergen we do NOT track is rejected
 * instead of ignored: silently dropping "sesame" would make the user believe they are protected.
 */
export function parseAllergens(values: readonly string[]): Allergen[] {
  const found = new Set<Allergen>();
  for (const value of values) {
    const key = clean(value);
    if (!key || key === "none") continue;
    const singular = key.replace(/s$/, "");
    const match =
      ALLERGEN_ALIASES[key.replace(/ /g, "_")] ?? ALLERGEN_ALIASES[singular.replace(/ /g, "_")] ?? ALLERGEN_ALIASES[singular];
    if (!match) {
      throw new DomainError(
        "INVALID_INPUT",
        `We don't have reliable data for the allergen "${value}", so we can't keep you safe from it. Supported: ${ALLERGENS.join(", ")}.`,
        { unsupported_allergen: value, supported: ALLERGENS },
      );
    }
    match.forEach((a) => found.add(a));
  }
  return ALLERGENS.filter((a) => found.has(a));
}

/** "Masala Dosa (Large)" and "Masala Dosa" are the same dish. */
export function baseDishName(name: string): string {
  return name.replace(/\s*\((Special|Combo|Large|Regular)\)$/i, "");
}
