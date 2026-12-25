"use client";

import { ALLERGENS, type Allergen, type Diet } from "@/domain/diet";
import { CITIES } from "@/domain/geo";

export type Taste = { diet: Diet; allergens: Allergen[]; city: string; budget: number | null };

const DIET_WORDS: Record<Diet, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "vegetarian plus egg", nonveg: "everything" };

export function DietSelect({ value, onChange, id }: { value: Diet; onChange: (d: Diet) => void; id?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value as Diet)} aria-label="Diet">
      {Object.entries(DIET_WORDS).map(([k, v]) => (
        <option key={k} value={k}>{v}</option>
      ))}
    </select>
  );
}

export function CitySelect({ value, onChange, id }: { value: string; onChange: (c: string) => void; id?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-label="City">
      {Object.keys(CITIES).map((c) => (
        <option key={c}>{c}</option>
      ))}
    </select>
  );
}

export function AllergenPicker({ value, onChange }: { value: readonly Allergen[]; onChange: (a: Allergen[]) => void }) {
  return (
    <span className="chips" role="group" aria-label="Allergies">
      {ALLERGENS.map((a) => {
        const on = value.includes(a);
        return (
          <button key={a} type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])}>
            {a.replace("_", " ")}
          </button>
        );
      })}
    </span>
  );
}
