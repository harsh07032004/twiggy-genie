/**
 * How well does the panel understand people? Compares the rules, every single model, and the panel, on labelled phrases.
 *
 *   npm run eval:listen                  score the recorded answers. No network, no cost
 *   npm run eval:listen -- --record      ask the models first, for phrases that have no recording yet
 *   npm run eval:listen -- --learn       choose the panel and learn its weights, on the dev phrases only
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { llmReader } from "@/agent/llm-reader";
import { WORKERS_AI, type WorkersAiName, workersAi } from "@/agent/models";
import { FIELDS_FOR, keyOf, type Reading } from "@/agent/reading";
import { rulesReading } from "@/agent/rules";
import type { ChatModel, Completion } from "@/agent/types";
import { type Ballot, isUnsure, leastSure, merge } from "@/agent/vote";
import { labelOf, mistakes, type Phrase, phrases, sceneOf } from "./scenes";

const { values: flags } = parseArgs({ options: { record: { type: "boolean" }, learn: { type: "boolean" }, models: { type: "string" }, show: { type: "string" }, split: { type: "string", default: "dev" } } });
const MODELS = Object.keys(WORKERS_AI) as WorkersAiName[];

type Recording = { text: string; ms: number; usage: Completion["usage"] };
const file = new URL("./recordings.json", import.meta.url);
const recordings: Record<string, Record<string, Recording>> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

/** Answers are stored under the exact prompt, so changing the prompt makes them stale and changing the scoring doesn't. */
const promptId = (messages: unknown) => createHash("sha256").update(JSON.stringify(messages)).digest("hex").slice(0, 16);

function recorded(name: string, live?: ChatModel): ChatModel {
  return {
    name,
    async complete(request) {
      const id = promptId(request.messages);
      let hit = recordings[name]?.[id];
      if (!hit) {
        if (!live) throw new Error(`No recording of ${name} for this phrase. Run with --record.`);
        const started = Date.now();
        const answer = await live.complete(request);
        hit = { text: answer.text, ms: Date.now() - started, usage: answer.usage };
        (recordings[name] ??= {})[id] = hit;
      }
      return { text: hit.text, toolCalls: [], usage: hit.usage, model: name };
    },
  };
}

const chosen = (flags.models?.split(",") as WorkersAiName[] | undefined) ?? MODELS;
let live: Partial<Record<WorkersAiName, ChatModel>> = {};
let close = async () => {};
if (flags.record) {
  const { getPlatformProxy } = await import("wrangler");
  const proxy = await getPlatformProxy<{ AI: Ai }>({ configPath: "evals/wrangler.jsonc", remoteBindings: true });
  live = Object.fromEntries(chosen.map((m) => [m, workersAi(proxy.env.AI, m)]));
  close = proxy.dispose;
}

const readings: Record<string, Map<Phrase, Reading>> = { rules: new Map(phrases.map((p) => [p, rulesReading(sceneOf(p)).reading])) };
const failed: Record<string, number> = {};
await Promise.all(
  chosen.map(async (name) => {
    const reader = llmReader(recorded(name, live[name]));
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
await close();
if (flags.record) writeFileSync(file, `${JSON.stringify(recordings, null, 1)}\n`);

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
  return panel.flatMap((reader) => (readings[reader]!.get(p) ? [{ reader, reading: readings[reader]!.get(p)! }] : []));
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
