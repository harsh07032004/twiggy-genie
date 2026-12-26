/**
 * How well does the panel understand people? Compares the rules, every single model, and the panel, on labelled phrases.
 *
 *   npm run eval:listen                  score the recorded answers. No network, no cost
 *   npm run eval:listen -- --record      ask the models first, for phrases that have no recording yet
 *   npm run eval:listen -- --learn       choose the panel and learn its weights, on the dev phrases only
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { llmReader } from "@/agent/llm-reader";
import { WORKERS_AI, type WorkersAiName } from "@/agent/models";
import { FIELDS_FOR, keyOf, type Reading } from "@/agent/reading";
import { rulesReading } from "@/agent/rules";
import { agree, type Ballot, isUnsure, leastSure, merge } from "@/agent/vote";
import { openRecorder } from "./recorder";
import { labelOf, mistakes, type Phrase, phrases, sceneOf } from "./scenes";

const { values: flags } = parseArgs({ options: { record: { type: "boolean" }, learn: { type: "boolean" }, models: { type: "string" }, show: { type: "string" }, split: { type: "string", default: "dev" } } });
const MODELS = Object.keys(WORKERS_AI) as WorkersAiName[];

const chosen = (flags.models?.split(",") as WorkersAiName[] | undefined) ?? MODELS;
const recorder = await openRecorder(flags.record ?? false, chosen);

const readings: Record<string, Map<Phrase, Reading>> = { rules: new Map(phrases.map((p) => [p, rulesReading(sceneOf(p)).reading])) };
const failed: Record<string, number> = {};
await Promise.all(
  chosen.map(async (name) => {
    const reader = llmReader(recorder.model(name));
    const mine = (readings[name] = new Map());
    const queue = [...phrases];
    const worker = async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          mine.set(p, (await reader.read(sceneOf(p), AbortSignal.timeout(30_000))).reading);
        } catch (error) {
          failed[name] = (failed[name] ?? 0) + 1;
          if (failed[name] === 1) console.warn(`${name}: ${(error as Error).message.slice(0, 160)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: flags.record ? 6 : 1 }, worker));
  }),
);
await recorder.close();

const of = (split: string) => phrases.filter((p) => p.split === split);
const right = (r: Reading | undefined, p: Phrase) => !!r && mistakes(r, labelOf(p)).length === 0;
const percent = (n: number, of: number) => `${n}/${of} (${Math.round((100 * n) / of)}%)`;

console.log("\n| Reader | dev: request right | test: request right |\n|---|---|---|");
for (const name of ["rules", ...chosen]) {
  const count = (split: string) => of(split).filter((p) => right(readings[name]!.get(p), p)).length;
  console.log(`| ${name} | ${percent(count("dev"), of("dev").length)} | ${percent(count("test"), of("test").length)} |${failed[name] ? ` ${failed[name]} without an answer` : ""}`);
}

if (flags.show) {
  if (flags.split === "test") console.log("\n(Looking at test mistakes is for reporting only. Tune on dev.)");
  for (const p of of(flags.split)) {
    const r = readings[flags.show]!.get(p);
    if (right(r, p)) continue;
    const label = labelOf(p);
    const wrong = r ? mistakes(r, label) : ["no answer"];
    console.log(`${p.state} "${p.text}": ${wrong.map((f) => (f in label ? `${f} is "${keyOf(r!, f as keyof Reading)}", should be "${keyOf(label, f as keyof Reading)}"` : f)).join("; ")}`);
  }
}

/**
 * THE PANEL
 *
 * The rules were tuned on the dev phrases, so there they look better than they are. Trust is therefore learned on
 * the held-out phrases, and to stay honest every phrase is scored with weights learned from the OTHER phrases
 * (ten folds). The model weights in src/agent/weights.json use all held-out phrases.
 */
type Weights = { ask_below: number; accuracy: Record<string, Record<string, number>> };
/** Doing the wrong thing annoys a person more than being asked one short question. */
const WRONG_COSTS = 4;
const ASK_COSTS = 1;
const FOLDS = 10;
const test = of("test");

function learn(panel: string[], from: Phrase[]): Weights {
  const accuracy: Weights["accuracy"] = {};
  for (const reader of panel) {
    const [hits, seen]: [Record<string, number>, Record<string, number>] = [{}, {}];
    for (const p of from) {
      const r = readings[reader]!.get(p);
      if (!r) continue;
      const label = labelOf(p);
      for (const field of ["act", ...(r.act === label.act ? FIELDS_FOR[label.act] : [])] as (keyof Reading)[]) {
        seen[field] = (seen[field] ?? 0) + 1;
        if (keyOf(r, field) === keyOf(label, field)) hits[field] = (hits[field] ?? 0) + 1;
      }
    }
    // (right + 1) / (seen + 2): three out of three is good, but it is not certainty.
    accuracy[reader] = Object.fromEntries(Object.keys(seen).map((f) => [f, Number((((hits[f] ?? 0) + 1) / (seen[f]! + 2)).toFixed(3))]));
  }
  const cost = (ask_below: number) => from.reduce((sum, p) => sum + { right: 0, asked: ASK_COSTS, wrong: WRONG_COSTS }[outcome(panel, p, { ask_below, accuracy })], 0);
  const options = [0, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95];
  const ask_below = options.reduce((best, t) => (cost(t) < cost(best) ? t : best));
  return { ask_below, accuracy };
}

function ballotsOf(panel: string[], p: Phrase): Ballot[] {
  return panel.flatMap((reader) => (readings[reader]!.get(p) ? [{ reader, reading: readings[reader]!.get(p)!, silent: reader === "rules" && rulesReading(sceneOf(p)).silent }] : []));
}
function outcome(panel: string[], p: Phrase, weights: Weights): "right" | "asked" | "wrong" {
  const ballots = ballotsOf(panel, p);
  if (!ballots.length) return "wrong";
  const merged = merge(ballots, sceneOf(p), weights);
  if (isUnsure(merged, weights)) return "asked";
  return mistakes(merged.reading, labelOf(p)).length === 0 ? "right" : "wrong";
}
function crossValidated(panel: string[]) {
  const folds = Array.from({ length: FOLDS }, (_, i) => learn(panel, test.filter((_, j) => j % FOLDS !== i)));
  const all = test.map((p, j) => ({ p, outcome: outcome(panel, p, folds[j % FOLDS]!) }));
  const count = (o: string) => all.filter((x) => x.outcome === o).length;
  return { all, right: count("right"), asked: count("asked"), wrong: count("wrong") };
}

const able = chosen.filter((m) => (failed[m] ?? 0) < 10);
const panels = [["rules"], ...able.map((m) => [m]), ...able.flatMap((a, i) => able.slice(i + 1).map((b) => ["rules", a, b])), ...able.flatMap((a, i) => able.slice(i + 1).flatMap((b, j) => able.slice(i + j + 2).map((c) => ["rules", a, b, c])))];
const devRight = (panel: string[]) => of("dev").filter((p) => outcome(panel, p, { ask_below: 0, accuracy: {} }) === "right").length;
console.log("\n| Panel | dev, equal votes | held-out: right | asked instead | wrong |\n|---|---|---|---|---|");
const ranked = panels.map((panel) => ({ panel, dev: devRight(panel), ...crossValidated(panel) }));
for (const r of ranked) console.log(`| ${r.panel.join(" + ")} | ${percent(r.dev, of("dev").length)} | ${percent(r.right, test.length)} | ${r.asked} | ${r.wrong} |`);

// What stopping early costs and saves: the vote ends when a model agrees with the rules, or both models have answered.
const speed = (name: string, times: number[]) => `| ${name} | ${(times.sort((a, b) => a - b)[Math.floor(times.length / 2)]! / 1000).toFixed(1)} s | ${(times[Math.floor(times.length * 0.95)]! / 1000).toFixed(1)} s |`;
const early = test.flatMap((p) => {
  const inOrder = ["gemma", "gpt-oss"].flatMap((name) => (readings[name]?.get(p) ? [{ name, ms: recorder.ms(name, sceneOf(p).text), ballot: ballotsOf([name], p)[0]! }] : [])).sort((a, b) => a.ms - b.ms);
  if (inOrder.length < 2) return [];
  const rules = ballotsOf(["rules"], p)[0]!;
  const stopped = agree([rules, inOrder[0]!.ballot]);
  const used = [rules, ...inOrder.slice(0, stopped ? 1 : 2).map((x) => x.ballot)];
  return [{ stopped, ms: inOrder[stopped ? 0 : 1]!.ms, gemma: inOrder.find((x) => x.name === "gemma")!.ms, right: mistakes(merge(used, sceneOf(p)).reading, labelOf(p)).length === 0 }];
});
if (early.length) {
  console.log(`\nStopping early on held-out phrases: ${early.filter((e) => e.stopped).length} of ${early.length} votes ended after one model, ${early.filter((e) => e.right).length} right.`);
  console.log("| Wait for the answer | median | slowest 5% |\n|---|---|---|");
  console.log(speed("Gemma alone", early.map((e) => e.gemma)));
  console.log(speed("Panel, stopping early", early.map((e) => e.ms)));
}

const PANEL = ["rules", "gemma", "gpt-oss"].filter((r) => readings[r]);
const final = learn(PANEL, test);
console.log(`\nAsk below: ${final.ask_below}`);
for (const p of phrases) {
  const merged = merge(ballotsOf(PANEL, p), sceneOf(p), final);
  const wrong = mistakes(merged.reading, labelOf(p));
  const sure = leastSure(merged)?.confidence ?? 1;
  if ((wrong.length && p.split === "dev") || sure < 0.8) console.log(`${p.split} ${sure.toFixed(2)} ${wrong.length ? `WRONG ${wrong}` : "right"} "${p.text}" ${merged.fields.filter((f) => new Set(f.votes.map((v) => v.value)).size > 1).map((f) => `${f.field}[${f.votes.map((v) => `${v.reader}:${v.value || "-"}`).join(", ")}]`).join(" ")}`);
}
if (flags.learn) writeFileSync(new URL("../src/agent/weights.json", import.meta.url), `${JSON.stringify(final, null, 1)}\n`);

export {};
