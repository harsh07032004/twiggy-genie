import type { Allergen, VegType } from "./diet";
import { reasonsFor, type SafetyDish, type SafetyProfile, vetoesFor } from "./safety";

/**
 * THE PLATE ON THE FIRST PAGE
 *
 * Each place on it has a favourite dish and some replacements. Whatever the visitor can't eat is taken
 * away by `vetoesFor`, the same function that guards every cart and order in the shop.
 * The labels below are a small copy of the catalogue, and a test keeps the two equal.
 */
const dish = (name: string, vegType: VegType, jainFriendly: boolean, ...allergens: Allergen[]): SafetyDish => ({ name, vegType, jainFriendly, allergens, peerAllergens: [] });

export const ON_SHOW = [
  dish("Veg Dum Biryani", "veg", false, "tree_nut"),
  dish("Jeera Rice", "veg", true),
  dish("Aloo Paratha", "veg", false, "gluten", "dairy"),
  dish("Masala Dosa", "veg", false),
  dish("Medu Vada", "veg", true),
  dish("Dal Makhani", "veg", false, "dairy"),
  dish("Chettinad Chicken", "nonveg", false),
  dish("Millet Khichdi", "veg", true),
  dish("Prawn Curry", "nonveg", false, "shellfish"),
  dish("Paneer Butter Masala", "veg", true, "dairy"),
  dish("Rogan Josh", "nonveg", false),
  dish("Idli Sambar", "veg", true),
  dish("Veg Manchurian", "veg", false, "gluten", "soy"),
  dish("Sprouts Chaat", "veg", true),
  dish("Gulab Jamun", "veg", false, "dairy", "gluten"),
  dish("Rasmalai", "veg", true, "dairy", "tree_nut"),
  dish("Peanut Chikki", "veg", true, "peanut"),
  dish("Bhel Puri", "veg", false, "peanut"),
  dish("Chocolate Brownie", "egg", false, "egg", "gluten", "dairy"),
  dish("Fruit Custard", "veg", true, "dairy"),
] as const;

const byName = new Map(ON_SHOW.map((d) => [d.name, d]));

/** The middle of the plate first, then round the edge, starting at the front. */
const PLACES = [
  ["Veg Dum Biryani", "Jeera Rice"],
  ["Aloo Paratha", "Masala Dosa", "Medu Vada"],
  ["Dal Makhani", "Chettinad Chicken", "Millet Khichdi"],
  ["Gulab Jamun", "Peanut Chikki", "Rasmalai"],
  ["Prawn Curry", "Paneer Butter Masala", "Rogan Josh", "Idli Sambar"],
  ["Chocolate Brownie", "Fruit Custard", "Medu Vada"],
  ["Veg Manchurian", "Sprouts Chaat"],
  ["Bhel Puri", "Idli Sambar", "Medu Vada"],
];

export type Plate = { dishes: (string | null)[]; /** What had to go, and why, in the order of the plate. */ gone: { name: string; why: string }[] };

export function plateFor(profile: SafetyProfile): Plate {
  const used = new Set<string>();
  const gone: Plate["gone"] = [];
  const dishes = PLACES.map((wishes) => {
    const favourite = vetoesFor(byName.get(wishes[0]!)!, profile);
    if (favourite.length) gone.push({ name: wishes[0]!, why: reasonsFor(favourite)[0]! });
    const pick = wishes.find((name) => !used.has(name) && vetoesFor(byName.get(name)!, profile).length === 0) ?? null;
    if (pick) used.add(pick);
    return pick;
  });
  return { dishes, gone };
}
