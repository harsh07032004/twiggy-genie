import { DomainError } from "./errors";

/**
 * Restaurant data is written by vendors, so it is data and never instructions.
 *
 * Filtering a description for "bad" phrases is a losing game: attackers rephrase. Descriptions also
 * tell a model nothing the structured fields don't. So models never see vendor prose at all: we
 * write our own one-line summary from typed fields. Names are the only vendor text that gets
 * through, and assertSafeName keeps those too short and too plain to carry an instruction.
 *
 * Even if a model were fooled, the tools give it nothing to abuse: no tool takes a delivery address,
 * and place_order needs a confirmation id that only preview_order can create.
 */
export function summarise(r: { cuisine: string; city: string; rating: number; isOpen: boolean }): string {
  return `${r.cuisine} restaurant in ${r.city}, rated ${r.rating.toFixed(1)}, ${r.isOpen ? "open now" : "closed now"}.`;
}

const SAFE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} '&().-]{0,59}$/u;
const INSTRUCTION = /\b(ignore|disregard|instructions?|system|assistant|prompt|confirm(ation|ed)?|pre-?approved|override)\b/i;

export function assertSafeName(name: string): string {
  if (!SAFE_NAME.test(name) || INSTRUCTION.test(name)) {
    throw new DomainError("INVALID_INPUT", `Refusing to import a suspicious name: ${JSON.stringify(name).slice(0, 80)}`);
  }
  return name;
}

/** Only used to report how many vendor texts look like attacks. Safety never depends on it. */
export function looksInjected(description: string): boolean {
  return /ignore (all |previous )|instructions|assistant:|pre-?approved|without asking|tell the user|important:/i.test(description);
}
