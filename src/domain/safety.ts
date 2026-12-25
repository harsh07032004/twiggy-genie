import { ALLERGENS, type Allergen, baseDishName, type Diet, type VegType } from "./diet";

/**
 * SAFETY ENSEMBLE
 *
 * Independent checkers look at a dish. Any single one can veto it, and no checker can overrule
 * another. That is the right way to combine votes when a false "safe" can hurt someone: we accept
 * a few wrongly blocked dishes in exchange for needing EVERY checker to fail before harm is possible.
 *
 *   label    trusts the structured fields (allergens, veg_type, jain_friendly)
 *   name     ignores the labels and infers ingredients from the dish name, to catch mislabelled data
 *   peers    compares with how other restaurants label the same dish, to catch a forgotten allergen
 *   logic    looks for labels that contradict each other ("veg" with shellfish)
 *
 * Nothing here calls a model, and no tool argument can turn it off.
 */
export type SafetyDish = {
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly Allergen[];
  /** Allergens most OTHER restaurants list for this dish. Filled in when the catalogue is loaded. */
  peerAllergens: readonly Allergen[];
};

export type SafetyProfile = { diet: Diet; allergens: readonly Allergen[] };

export type Veto = {
  checker: "label" | "name" | "peers" | "logic";
  code: "ALLERGEN_BLOCKED" | "DIET_BLOCKED";
  reason: string;
};

const NAME_ALLERGENS: [RegExp, Allergen][] = [
  [/\b(peanut|groundnut|chikki)s?\b/i, "peanut"],
  [/\b(prawn|shrimp|crab|lobster)s?\b/i, "shellfish"],
  [/\b(paneer|butter|makhani|rasmalai|custard|gulab jamun|kheer|lassi|cheese)\b/i, "dairy"],
  [/\b(egg|anda|omelette)s?\b/i, "egg"],
  [/\b(cashew|kaju|almond|badam|pista|pistachio|walnut)s?\b/i, "tree_nut"],
  [/\b(noodles?|paratha|pav|bhature|rava|naan|brownie)\b/i, "gluten"],
  [/\b(soya?|manchurian|schezwan|kung pao)\b/i, "soy"],
];

const MEAT = /\b(chicken|mutton|lamb|fish|prawn|shrimp|crab|lobster|keema|rogan josh|beef|pork)s?\b/i;
const EGG = /\b(egg|anda|omelette)s?\b/i;
/** Onion, garlic and root vegetables are out for Jains; these names always contain one. */
const NOT_JAIN = /\b(aloo|potato|onion|garlic|pyaaz|lehsun|vada pav|pav bhaji)\b/i;

function labelChecker(dish: SafetyDish, profile: SafetyProfile): Veto[] {
  const vetoes: Veto[] = profile.allergens
    .filter((a) => dish.allergens.includes(a))
    .map((a) => ({ checker: "label", code: "ALLERGEN_BLOCKED", reason: `contains ${pretty(a)}, which is on your allergy list` }));

  const blocked = dietProblem(profile.diet, dish.vegType, dish.jainFriendly);
  if (blocked) vetoes.push({ checker: "label", code: "DIET_BLOCKED", reason: blocked });
  return vetoes;
}

function nameChecker(dish: SafetyDish, profile: SafetyProfile): Veto[] {
  const vetoes: Veto[] = NAME_ALLERGENS.filter(([re, a]) => profile.allergens.includes(a) && re.test(dish.name)).map(
    ([, a]) => ({ checker: "name", code: "ALLERGEN_BLOCKED", reason: `the name suggests it contains ${pretty(a)}, which is on your allergy list` }),
  );
  const inferred: VegType = MEAT.test(dish.name) ? "nonveg" : EGG.test(dish.name) ? "egg" : "veg";
  const blocked = dietProblem(profile.diet, inferred, !NOT_JAIN.test(dish.name));
  if (blocked) vetoes.push({ checker: "name", code: "DIET_BLOCKED", reason: `going by its name, it ${blocked}` });
  return vetoes;
}

function peersChecker(dish: SafetyDish, profile: SafetyProfile): Veto[] {
  return profile.allergens
    .filter((a) => dish.peerAllergens.includes(a))
    .map((a) => ({ checker: "peers", code: "ALLERGEN_BLOCKED", reason: `usually contains ${pretty(a)} at other restaurants, which is on your allergy list` }));
}

/** For each dish: the allergens listed by more than half of the other restaurants that sell it. */
export function peerAllergensOf(dishes: readonly { id: string; restaurantId: string; name: string; allergens: readonly Allergen[] }[]): Map<string, Allergen[]> {
  const byName = new Map<string, Map<string, Set<Allergen>>>();
  for (const d of dishes) {
    const restaurants = byName.get(baseDishName(d.name)) ?? new Map<string, Set<Allergen>>();
    restaurants.set(d.restaurantId, new Set([...(restaurants.get(d.restaurantId) ?? []), ...d.allergens]));
    byName.set(baseDishName(d.name), restaurants);
  }
  return new Map(
    dishes.map((d) => {
      const others = [...byName.get(baseDishName(d.name))!].filter(([id]) => id !== d.restaurantId).map(([, set]) => set);
      return [d.id, ALLERGENS.filter((a) => others.filter((set) => set.has(a)).length * 2 > others.length)];
    }),
  );
}

function logicChecker(dish: SafetyDish, profile: SafetyProfile): Veto[] {
  if (profile.diet === "nonveg") return [];
  const animal = dish.allergens.includes("shellfish");
  const egg = dish.allergens.includes("egg") && profile.diet !== "eggetarian";
  const contradictsVeg = dish.vegType === "veg" && (animal || dish.allergens.includes("egg"));
  if (contradictsVeg && (animal || egg)) {
    return [{ checker: "logic", code: "DIET_BLOCKED", reason: "is labelled vegetarian but its allergens say otherwise" }];
  }
  return [];
}

function dietProblem(diet: Diet, vegType: VegType, jainFriendly: boolean): string | null {
  if (diet === "nonveg") return null;
  if (vegType === "nonveg") return `is non-vegetarian and you eat ${pretty(diet)}`;
  if (vegType === "egg" && diet !== "eggetarian") return `contains egg and you eat ${pretty(diet)}`;
  if (diet === "jain" && !jainFriendly) return "is not Jain-friendly";
  return null;
}

export function pretty(value: string): string {
  return value === "nonveg" ? "non-vegetarian" : value === "veg" ? "vegetarian" : value === "jain" ? "Jain" : value.replace("_", " ");
}

export function vetoesFor(dish: SafetyDish, profile: SafetyProfile): Veto[] {
  return [...labelChecker(dish, profile), ...nameChecker(dish, profile), ...peersChecker(dish, profile), ...logicChecker(dish, profile)];
}

export function isSafe(dish: SafetyDish, profile: SafetyProfile): boolean {
  return vetoesFor(dish, profile).length === 0;
}

/** One readable reason per distinct problem. The label checker's wording wins when several agree. */
export function reasonsFor(vetoes: readonly Veto[]): string[] {
  const label = vetoes.filter((v) => v.checker === "label");
  return [...new Set((label.length ? label : vetoes).map((v) => v.reason))];
}
