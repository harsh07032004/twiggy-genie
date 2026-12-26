import { type Allergen, ALLERGENS, allergensNamed } from "@/domain/diet";
import { type Act, ACTS, EMPTY, FIELDS_FOR, keyOf, type Reading, type Scene } from "./reading";
import learned from "./weights.json";

/**
 * THE PANEL
 *
 * Several independent readers fill in the same form. Code then merges the forms, field by field:
 *
 *   Vote on taste. A reader's vote weighs what it earned: w = ln((K-1) · p / (1-p)), where p is how often
 *   this reader was right about this field on our labelled phrases and K is how many answers are possible.
 *   Adding these weights up is the Bayes-optimal way to combine independent voters, and it turns directly
 *   into a probability that the winner is right.
 *
 *   Veto on safety. An allergy is never outvoted: one reader is enough if the user's own words name it.
 *
 * When no answer to an important field gets past ASK_BELOW, Genie asks instead of acting.
 */
export type Ballot = { reader: string; reading: Reading; /** Had no opinion. Counts only when nobody else has one. */ silent?: boolean };
export type FieldVote = { field: string; value: string; confidence: number; votes: { reader: string; value: string }[] };

type Weights = { ask_below: number; accuracy: Record<string, Partial<Record<string, number>>> };
const WEIGHTS = learned as Weights;
/** Before a reader has been measured, it counts as right four times out of five. */
const UNMEASURED = 0.8;
/** For open fields such as a dish name: how many plausible answers a wrong reader spreads over. */
const PLAUSIBLE = 10;

export function tally(votes: readonly { value: string; accuracy: number }[], possible: number): { value: string; confidence: number }[] {
  const score = new Map<string, number>();
  for (const { value, accuracy } of votes) {
    const p = Math.min(0.98, Math.max(0.3, accuracy));
    score.set(value, (score.get(value) ?? 0) + Math.log(((possible - 1) * p) / (1 - p)));
  }
  const weights = [...score].map(([value, s]) => ({ value, weight: Math.exp(s) }));
  // Answers nobody gave keep a little probability too.
  const total = weights.reduce((sum, w) => sum + w.weight, 0) + Math.max(0, possible - weights.length);
  return weights.map(({ value, weight }) => ({ value, confidence: weight / total })).sort((a, b) => b.confidence - a.confidence);
}

const HARM = /\b(?:hospital|ambulance|epipen|anaphyla\w*|swell\w*|swollen|hives|rash(?:es)?|itch\w*|khujli|vomit\w*|ulti|sick|bimaa?r|throat|breathe|die|dying|reactions?|allerg\w*|intoleran\w*|doctor|takleef|digest|hazam)\b|एलर्जी|बीमार/i;

const LIMITS: readonly string[] = ["max_price", "max_minutes"];

export type Merged = {
  reading: Reading;
  fields: FieldVote[];
  rivals: Reading[];
  /** Allergies that one language model heard and another did not. They count, and Genie asks about them. */
  doubt: Allergen[];
};

export function merge(all: readonly Ballot[], scene: Scene, weights: Weights = WEIGHTS): Merged {
  const ballots = all.some((b) => !b.silent) ? all.filter((b) => !b.silent) : all;
  const accuracy = (reader: string, field: string) => weights.accuracy[reader]?.[field] ?? UNMEASURED;
  const merged: Reading = { ...EMPTY };
  const fields: FieldVote[] = [];

  const vote = (field: keyof Reading, among: readonly Ballot[]) => {
    const votes = among.map((b) => ({ reader: b.reader, value: keyOf(b.reading, field) }));
    const result = tally(votes.map((v) => ({ value: v.value, accuracy: accuracy(v.reader, field) })), field === "act" ? Object.keys(ACTS).length : PLAUSIBLE);
    let winner = result[0]!;
    // Equal support for two limits: the stricter one can't disappoint anybody.
    if (LIMITS.includes(field)) winner = result.filter((r) => r.confidence > winner.confidence - 0.01).sort((a, b) => (Number(a.value) || Infinity) - (Number(b.value) || Infinity))[0]!;
    const source = among.find((b) => keyOf(b.reading, field) === winner.value)!.reading;
    Object.assign(merged, { [field]: source[field] });
    fields.push({ field, value: winner.value, confidence: winner.confidence, votes });
    return result;
  };

  const acts = vote("act", ballots);
  for (const field of FIELDS_FOR[merged.act]) {
    if (field === "avoid") continue;
    // Readers who heard a different request have no opinion on the details of this one.
    const same = ballots.filter((b) => b.reading.act === merged.act);
    vote(field, same);
  }

  // Safety is a veto, not a vote. One reader is enough when the user named the food; two when nobody can see where it came from.
  const named = allergensNamed(scene.text);
  const heard = ALLERGENS.filter((a) => {
    const by = ballots.filter((b) => b.reading.avoid.includes(a)).length;
    return by >= 2 || (by === 1 && (named.includes(a) || ballots.length === 1));
  });
  // "Nuts" alone can mean both kinds, so hearing one of them blocks both.
  const nuts: Allergen[] = ["peanut", "tree_nut"];
  if (/(?<!tree[ _-])\bnuts?\b/i.test(scene.text) && nuts.some((n) => heard.includes(n))) heard.push(...nuts.filter((n) => !heard.includes(n)));
  merged.avoid = ALLERGENS.filter((a) => heard.includes(a));
  const models = ballots.filter((b) => b.reader !== "rules");
  const hearing = (a: Allergen) => models.filter((b) => b.reading.avoid.includes(a)).length;
  // THE TRIPWIRE: a food and a word for harm in one message, and nobody heard an allergy. Asking costs a second.
  const overheard = HARM.test(scene.text) ? named.filter((a) => !merged.avoid.includes(a)) : [];
  merged.avoid = ALLERGENS.filter((a) => merged.avoid.includes(a) || overheard.includes(a));
  const doubt = named.filter((a) => overheard.includes(a) || ( hearing(a) === 1 && models.length > 1 && !ballots.some((b) => b.reader === "rules" && b.reading.avoid.includes(a))));
  if (ballots.some((b) => b.reading.avoid.length)) {
    fields.push({ field: "avoid", value: heard.join(" + "), confidence: 1, votes: ballots.map((b) => ({ reader: b.reader, value: keyOf(b.reading, "avoid") })) });
  }

  // For a question: the best complete reading behind each act, and each dish, that had support.
  const rivals: Reading[] = [];
  const add = (reading: Reading) => {
    if (!rivals.some((r) => r.act === reading.act && FIELDS_FOR[r.act].every((f) => keyOf(r, f) === keyOf(reading, f)))) rivals.push(reading);
  };
  add(merged);
  for (const { value } of acts) for (const b of ballots) if (b.reading.act === (value as Act)) add({ ...b.reading, avoid: merged.avoid });
  return { reading: merged, fields, rivals, doubt };
}

/** The fields that decide what ends up on the ticket. Being unsure here is worth a question. */
const DECISIVE: Partial<Record<Act, readonly string[]>> = { find: ["act", "dishes"], swap: ["act", "dishes", "target"], quantity: ["act", "quantity", "target"], remove: ["act", "target"], choose: ["act", "option"], cancel: ["act"] };

export function leastSure(merged: Merged): FieldVote | null {
  const watched = DECISIVE[merged.reading.act] ?? ["act"];
  return merged.fields.filter((f) => watched.includes(f.field)).sort((a, b) => a.confidence - b.confidence)[0] ?? null;
}
export const isUnsure = (merged: Merged, weights: Weights = WEIGHTS): boolean => {
  const field = leastSure(merged);
  // A single reader can't disagree with itself; asking only makes sense when the panel is split.
  return !!field && new Set(field.votes.map((v) => v.value)).size > 1 && field.confidence < weights.ask_below;
};

/** Two or more readers filled in exactly the same form. */
export function agree(ballots: readonly Ballot[]): boolean {
  const [first, ...others] = ballots;
  return !!first && others.length > 0 && others.every(({ reading }) => reading.act === first.reading.act && keyOf(reading, "avoid") === keyOf(first.reading, "avoid") && FIELDS_FOR[reading.act].every((f) => keyOf(reading, f) === keyOf(first.reading, f)));
}

/** What the web app shows of all this. */
export type Panel = {
  readers: { name: string; ms: number; state: "read" | "not needed" | "too slow" | "unavailable"; heard: string }[];
  /** "code": the message was so plain that the rules read it alone. */
  by: "code" | "panel";
  heard: string;
  confidence: number;
  /** Where the readers disagreed, and what won. */
  split: FieldVote[];
};
