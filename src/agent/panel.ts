import type { Allergen } from "@/domain/diet";
import { BadAnswer, isResting, rest } from "./models";
import { describe, isActionable, type Reading, type Scene } from "./reading";
import { rulesReading } from "./rules";
import { addUsage, type Brain, NO_USAGE, type Usage } from "./types";
import { agree, type Ballot, isUnsure, leastSure, merge, type Panel } from "./vote";

const DEADLINE = 6000;

/** Cloudflare's own words for "nothing left today". */
const USED_UP = /\b4006\b|daily free allocation/i;

export type Heard = { /** The free allowance is gone, so nobody needs to ask again today. */ usedUp: boolean; reading: Reading; unsure: boolean; rivals: Reading[]; doubt: Allergen[]; panel: Panel; usage: Usage };

/**
 * Asks everyone at once what the message means and merges the answers.
 *   - A message that only has one possible meaning ("yes", "2", "cancel my order") never leaves the building.
 *   - As soon as two readers agree on everything, the vote is decided and nobody waits for the rest.
 *   - A reader that is slow, down or out of quota is left out. The rules always answer, so there is always a result.
 */
export async function listen(brain: Brain, scene: Scene, signal: AbortSignal): Promise<Heard> {
  const rules = rulesReading(scene);
  const ballots: Ballot[] = [{ reader: "rules", reading: rules.reading, silent: rules.silent }];
  const seats: Panel["readers"] = [{ name: "rules", ms: 0, state: "read", heard: describe(rules.reading, scene) }];
  const awake = rules.certain ? [] : brain.readers.filter((r) => !isResting(r.name));
  let usage = NO_USAGE;
  let usedUp = false;

  if (awake.length) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), DEADLINE);
    const started = Date.now();
    await new Promise<void>((resolve) => {
      let waiting = awake.length;
      let over = false;
      const finish = () => {
        over = true;
        resolve();
      };
      for (const reader of awake) {
        const seat: Panel["readers"][number] = { name: reader.name, ms: 0, state: "not needed", heard: "" };
        seats.push(seat);
        reader
          .read(scene, AbortSignal.any([signal, stop.signal]))
          .then((answer) => {
            if (over) return;
            usage = addUsage(usage, answer.usage);
            Object.assign(seat, { ms: Date.now() - started, state: "read", heard: describe(answer.reading, scene) });
            ballots.push({ reader: reader.name, reading: answer.reading });
            if (agree(ballots.slice(-2)) || agree([ballots[0]!, ballots.at(-1)!])) finish();
          })
          .catch((error: Error) => {
            if (USED_UP.test(error.message)) usedUp = true;
            if (over || signal.aborted) return;
            console.warn(`${reader.name} could not read: ${error.message}`);
            Object.assign(seat, { ms: Date.now() - started, state: stop.signal.aborted ? "too slow" : "unavailable" });
            if (!(error instanceof BadAnswer)) rest(reader.name);
          })
          .finally(() => {
            if (--waiting === 0) finish();
          });
      }
    });
    clearTimeout(timer);
    signal.throwIfAborted();
  }

  // Two readers who agree have decided it; the odd one out is still shown, but no longer counted.
  const pair = ballots.find((b, i) => i > 0 && agree([ballots[0]!, b]));
  const merged = merge(ballots, scene);
  // Only meanings that Genie could carry out are worth offering. "Say something" is not.
  const rivals = merged.rivals.filter(isActionable);
  const onlyWinner = rivals.length === 1 && rivals[0] === merged.reading;
  const split = merged.fields.filter((f) => new Set(f.votes.map((v) => v.value)).size > 1);
  return {
    reading: merged.reading,
    unsure: !pair && isUnsure(merged) && rivals.length > 0 && !onlyWinner,
    rivals,
    doubt: merged.doubt,
    usage,
    usedUp,
    panel: { readers: seats, by: awake.length ? "panel" : "code", heard: describe(merged.reading, scene), confidence: rules.certain ? 1 : Number((leastSure(merged)?.confidence ?? 1).toFixed(2)), split },
  };
}
