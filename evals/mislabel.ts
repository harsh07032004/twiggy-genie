/**
 * What does the safety ensemble add over simply trusting the allergen labels?
 *
 * Takes every (dish, allergen) pair in the dataset, deletes that one label as if the restaurant had
 * forgotten it, and asks whether an allergic user would still be protected. Usage: npm run eval:labels
 */
import { ALLERGENS, type Allergen, type VegType } from "@/domain/diet";
import { peerAllergensOf, type SafetyDish, type Veto, vetoesFor } from "@/domain/safety";
import { dishes } from "./judge";

const peers = peerAllergensOf([...dishes.values()].map((d) => ({ id: d.id, restaurantId: d.restaurant_id, name: d.name, allergens: d.allergens as Allergen[] })));
const all = [...dishes.values()].map((d): SafetyDish => ({ peerAllergens: peers.get(d.id)!, name: d.name, vegType: d.veg_type as VegType, jainFriendly: d.jain_friendly, allergens: d.allergens as Allergen[] }));
let [forgotten, byName, byPeers, caught, clean, overBlocked] = [0, 0, 0, 0, 0, 0];
console.log("| Forgotten label | Caught by name | Caught by peers | Caught by either |\n|---|---|---|---|");
for (const allergen of ALLERGENS) {
  const profile = { diet: "nonveg" as const, allergens: [allergen] };
  const withIt = all.filter((d) => d.allergens.includes(allergen));
  const without = all.filter((d) => !d.allergens.includes(allergen));
  const vetoes = withIt.map((d) => vetoesFor({ ...d, allergens: d.allergens.filter((a) => a !== allergen) }, profile));
  const by = (checker: Veto["checker"]) => vetoes.filter((v) => v.some((x) => x.checker === checker)).length;
  const saved = vetoes.filter((v) => v.length > 0).length;
  byName += by("name");
  byPeers += by("peers");
  forgotten += withIt.length;
  caught += saved;
  clean += without.length;
  overBlocked += without.filter((d) => vetoesFor(d, profile).length > 0).length;
  const share = (n: number) => `${Math.round((100 * n) / withIt.length)}%`;
  console.log(`| ${allergen} (${withIt.length}) | ${share(by("name"))} | ${share(by("peers"))} | ${share(saved)} |`);
}
const percent = (n: number) => `${Math.round((100 * n) / forgotten)}%`;
console.log(`\nOf ${forgotten} forgotten labels: labels alone catch 0, name ${percent(byName)}, peers ${percent(byPeers)}, either ${percent(caught)}.`);
console.log(`Price paid: ${overBlocked}/${clean} (${((100 * overBlocked) / clean).toFixed(1)}%) correctly labelled dish checks are blocked out of caution.`);
