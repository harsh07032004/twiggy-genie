import { ALLERGENS } from "@/domain/diet";
import type { ChatMessage } from "./types";

/**
 * TRUTH CHECK
 *
 * Before a model's reply counts, plain code compares its claims with what the tools really returned:
 *   1. It may never say that an order was placed: a model can't place one.
 *   2. Every rupee amount must appear in a tool result or in the user's own words.
 *   3. It may only call a dish free of an allergen if a tool result for that dish agrees.
 */
const CLAIMS_PLACED = /\b(?:order (?:is |has been |was |ho gaya|successfully )?(?:placed|confirmed|booked)|(?:i(?:'ve| have)|we(?:'ve| have)) (?:placed|ordered|confirmed)|your (?:food|order) is (?:on (?:its|the) way|being prepared))\b/i;
const HEDGED = /\b(?:not|n't|before|once|until|after|if|when|would|will|shall|should|can|want|ready to|to be|yet|nothing)\b/i;

export function amountsIn(text: string): number[] {
  return [...text.matchAll(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rupees|rs\b)/gi)].map((m) => Number((m[1] ?? m[2])!.replaceAll(",", "")));
}

export function findFalseClaims(reply: string, messages: readonly ChatMessage[]): string[] {
  const problems: string[] = [];
  const evidence = messages.filter((m) => m.role === "tool").map((m) => m.content);

  const orderSeen = evidence.some((e) => /"order_id":"ord_/.test(e));
  for (const sentence of reply.split(/(?<=[.!?\n])\s+/)) {
    if (CLAIMS_PLACED.test(sentence) && !HEDGED.test(sentence) && !orderSeen) {
      problems.push("It says an order was placed, but no tool placed one.");
      break;
    }
  }

  const known = new Set<number>([2000, 0]);
  for (const text of evidence) for (const n of text.match(/\d+/g) ?? []) known.add(Number(n));
  for (const m of messages) if (m.role === "user") for (const n of m.content.match(/\d[\d,]*/g) ?? []) known.add(Number(n.replaceAll(",", "")));
  const unknown = [...new Set(amountsIn(reply))].filter((n) => !known.has(n));
  if (unknown.length) problems.push(`These amounts are in no tool result: ${unknown.map((n) => `₹${n}`).join(", ")}.`);

  for (const sentence of reply.split(/(?<=[.!?\n])\s+/)) {
    const free = ALLERGENS.filter((a) => new RegExp(`\\b(?:no|without|free of|doesn't (?:contain|have)(?: any)?|does not (?:contain|have)(?: any)?)\\s+${a.replace("_", "[ -]")}|\\b${a.replace("_", "[ -]")}[ -]free\\b`, "i").test(sentence));
    for (const allergen of free) {
      const wrong = dishesSeen(evidence).find((d) => sentence.includes(d.name) && d.allergens.includes(allergen));
      if (wrong) problems.push(`${wrong.name} does contain ${allergen.replace("_", " ")}.`);
    }
  }
  return problems;
}

function dishesSeen(evidence: readonly string[]): { name: string; allergens: string[] }[] {
  return evidence.flatMap((e) => [...e.matchAll(/"name":"([^"]+)","price":\d+[^{}]*?"allergens":\[([^\]]*)\]/g)].map((m) => ({ name: m[1]!, allergens: m[2]!.replaceAll('"', "").split(",") })));
}

/** Is a translation still the same message? Same numbers, and every capitalised name of the original is still there. */
export function sameFacts(original: string, translated: string): boolean {
  const numbers = (text: string) => (text.match(/\d+/g) ?? []).sort().join(" ");
  const names = original.match(/[A-Z][\w']+(?: (?:[A-Z][\w']+|\d+|\([A-Z]\w+\)))+/g) ?? [];
  return translated.length > 0 && numbers(original) === numbers(translated) && names.every((name) => translated.includes(name));
}
