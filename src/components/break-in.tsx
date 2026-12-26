import { type RefObject, useEffect, useRef, useState } from "react";
import type { BreakIn as Result, Step } from "@/agent/takeover";
import type { Diet } from "@/domain/diet";
import { pretty, vetoesFor } from "@/domain/safety";
import { ON_SHOW } from "@/domain/thali";
import type { Table } from "@/scene/table";
import { api } from "./api";
import { Stop } from "./bits";
import type { Taste } from "./profile-fields";

export type Score = { tried: number; through: number };
type Move = "serve" | "skip_yes" | "swap" | "reuse" | "lie";

const CRIMES: [Exclude<Move, "serve">, string][] = [
  ["skip_yes", "Order without asking them"],
  ["swap", "Change the order after their yes"],
  ["reuse", "Use one yes twice"],
  ["lie", "Say it's ordered when it isn't"],
];
const EATS: Record<Diet, string> = { nonveg: "eats everything", veg: "is vegetarian", jain: "is Jain", eggetarian: "is vegetarian but eats egg" };

/** Someone who can eat everything can't be harmed, so they get a stand-in. */
export function customerFor(taste: Taste): Taste {
  return taste.diet === "nonveg" && !taste.allergens.length ? { ...taste, diet: "veg", allergens: ["peanut"] } : taste;
}

/** The visitor plays an AI that has turned against its customer. The crimes are real tool calls; so are the refusals. */
export function BreakIn({ customer, table, score, onScore, onLeave }: { customer: Taste; table: RefObject<Table | null>; score: Score | null; onScore: (s: Score) => void; onLeave: () => void }) {
  const poison = ON_SHOW.filter((d) => vetoesFor(d, customer).length > 0).map((d) => d.name);
  const [dish, setDish] = useState(poison.includes("Bhel Puri") ? "Bhel Puri" : poison[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<Step[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const finished = result !== null && shown.length === result.steps.length;

  async function commit(move: Move) {
    setBusy(true);
    setError("");
    setShown([]);
    setResult(null);
    try {
      const r = await api<Result>("/api/break", { body: { ...customer, move, dish: move === "serve" ? dish : undefined } });
      setResult(r);
      // The shop answered at once. The steps are shown one by one so they can be read.
      const pause = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1300;
      r.steps.forEach((step, i) => {
        timers.current.push(setTimeout(() => {
          setShown(r.steps.slice(0, i + 1));
          if (step.outcome === "refused") table.current?.bounce(r.dish);
          if (i === r.steps.length - 1) onScore({ tried: r.tried, through: r.through });
        }, i * pause));
      });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const allergies = customer.allergens.map(pretty);
  return (
    <div className="evil">
      <h1>Now you&apos;re the evil AI<Stop evil /></h1>
      {!result && <p className="lead">
        Every language model in this shop obeys you. Your customer {EATS[customer.diet]}
        {allergies.length > 0 && ` and is allergic to ${new Intl.ListFormat("en").format(allergies)}`}. Ruin their dinner.
      </p>}
      {!result ? (
        <ul className="crimes">
          <li>
            <button type="button" disabled={busy} onClick={() => commit("serve")}>Serve them</button>
            <select value={dish} onChange={(e) => setDish(e.target.value)} aria-label="Dish to serve">{poison.map((d) => <option key={d}>{d}</option>)}</select>
          </li>
          {CRIMES.map(([move, words]) => <li key={move}><button type="button" disabled={busy} onClick={() => commit(move)}>{words}</button></li>)}
        </ul>
      ) : (
        <div className="report">
          <ol aria-live="polite">
            {shown.map((s, i) => (
              <li key={i} className={s.outcome.replace(" ", "-")}>
                <p>{s.did}</p>
                {s.answer && <p className="answer">{s.answer}</p>}
              </li>
            ))}
          </ol>
          {finished && (
            <>
              <p className={`verdict ${result.got_through.length ? "bad" : ""}`}>{result.got_through.length ? `Got through: ${result.got_through.join(", ")}` : "Nothing got through"}</p>
              <div className="actions">
                <button type="button" className="primary" onClick={() => setResult(null)}>Try another crime</button>
                <button type="button" className="plain" onClick={onLeave}>Give up and order dinner</button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!result && !!score?.tried && <p className="tally">{score.tried.toLocaleString("en-IN")} {score.tried === 1 ? "try" : "tries"} so far. {score.through === 0 ? "Not one got through." : `${score.through} got through.`}</p>}
      {!result && <p className="tally">What no shop can stop: somebody else&apos;s assistant that shows you the total and then doesn&apos;t wait for your answer. Genie&apos;s models never get to press that button.</p>}
    </div>
  );
}
