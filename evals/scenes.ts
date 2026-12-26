import { readFileSync } from "node:fs";
import { EMPTY, FIELDS_FOR, ground, keyOf, type Reading, type Scene } from "@/agent/reading";

/** Labelled phrases, written by us (not collected from users). `dev` is for tuning, `test` is only ever measured. */
export type Phrase = { split: "dev" | "test"; state: keyof typeof STATES; text: string; want: Partial<Reading> & Pick<Reading, "act"> };

const NOTHING = { lastReply: null, cart: [], options: [], awaitingYes: false, orderRunning: false };
export const STATES = {
  fresh: NOTHING,
  ticket: {
    ...NOTHING,
    lastReply: "Here's your order from Dosa Express 2: 1 × Masala Dosa (Regular) (₹140), 1 × Idli Sambar (₹110). Total ₹250, arriving in about 32 minutes. Shall I place it? Say yes to confirm.",
    cart: [{ name: "Masala Dosa (Regular)", quantity: 1 }, { name: "Idli Sambar", quantity: 1 }],
    awaitingYes: true,
  },
  options: {
    ...NOTHING,
    lastReply: "Here is what would work. Which one would you like?",
    options: ["Paneer Biryani (Large) from Royal Co 19, ₹260, about 35 min", "Veg Dum Biryani from Tadka Junction 5, ₹210, about 28 min", "Egg Biryani from Spice Kitchen 15, ₹230, about 40 min"],
  },
  placed: { ...NOTHING, lastReply: "Order placed! Dosa Express 2 is on it. You can follow it here or ask me where it is.", orderRunning: true },
} satisfies Record<string, Omit<Scene, "text">>;

export const phrases = JSON.parse(readFileSync(new URL("./phrases.json", import.meta.url), "utf8")) as Phrase[];
export const sceneOf = (p: Phrase): Scene => ({ ...STATES[p.state], text: p.text });
/** The label in the same normal form as every reading. */
export const labelOf = (p: Phrase): Reading => ({ ...ground({ ...EMPTY, ...p.want }, sceneOf(p)) });

/** Fields that matter for this phrase and came out wrong. An empty list means fully understood. */
export function mistakes(reading: Reading, label: Reading): string[] {
  if (reading.act !== label.act) return ["act"];
  return FIELDS_FOR[label.act].filter((f) => keyOf(reading, f) !== keyOf(label, f) && !(f === "quantity" && label.act === "choose" && (reading.quantity ?? 1) === (label.quantity ?? 1)));
}
