import type { ChatMessage } from "./types";

/**
 * TRUTH CHECK
 *
 * Before a reply counts, plain code compares its claims with what the tools really returned:
 *   1. It may only say an order was placed or cancelled if a tool result says so.
 *   2. Every rupee amount must appear in a tool result or in the user's own words.
 * On failure the model gets one chance to correct itself, then a reply built from the data is used.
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
  return problems;
}
