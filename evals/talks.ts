/**
 * Holds hundreds of messy conversations with Genie and checks the promises in evals/fuzz.ts after every reply.
 * One third is heard by the rules alone, one third by a listener that slips the way real models did, and one third by
 * three listeners that mishear on purpose.
 *
 *   npm run eval:talks                                          600 conversations, about a minute. No network, no cost
 *   npm run eval:talks -- --talks 60 --seed 7 --verbose
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { RULES_ONLY } from "@/agent/brain";
import { openStore } from "@/db/client";
import { nodeEngine } from "@/db/node";
import { type Broken, hardOfHearing, holdTalk, slipsLikeAModel } from "./fuzz";

const { values: flags } = parseArgs({ options: { talks: { type: "string", default: "600" }, seed: { type: "string", default: "1" }, verbose: { type: "boolean" }, part: { type: "boolean" }, save: { type: "boolean" } } });
const [talks, seed] = [Number(flags.talks), Number(flags.seed)];
const TURNS = 9;
type Found = Broken & { seed: number };

if (flags.part) {
  // A clock of our own: opening hours and cooking times then never depend on when this runs, and every seed repeats.
  let time = 0;
  const ctx = { ...(await openStore(nodeEngine())), now: () => new Date((time += 5)) };
  const found: Found[] = [];
  for (let i = seed; i < seed + talks; i++) {
    time = Date.UTC(2026, 11, 26 + i, 0, i % 1440); // a day and a minute of its own
    const brain = [hardOfHearing(i), RULES_ONLY, slipsLikeAModel(i)][i % 3]!;
    for (const b of await holdTalk(ctx, i, brain, i % 3 !== 0, TURNS)) found.push({ ...b, seed: i });
  }
  process.stdout.write(JSON.stringify(found));
  process.exit(0);
}

// Conversations don't depend on each other, so a few processes share them.
const PARTS = 4;
const each = Math.ceil(talks / PARTS);
const started = Date.now();
const parts = await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise<Found[]>((done, fail) => {
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "--part", "--talks", String(each), "--seed", String(seed + i * each)], { stdio: ["ignore", "pipe", "pipe"] });
  let [out, err] = ["", ""];
  child.stderr.on("data", (d) => (err += d));
  child.stdout.on("data", (d) => (out += d));
  child.on("exit", (code) => (code === 0 ? done(JSON.parse(out) as Found[]) : fail(new Error(`Part ${i + 1} stopped with code ${code}: ${err.slice(-600)}`))));
})));
const found = parts.flat();
const held = each * PARTS;
console.log(`${held} conversations, ${held * TURNS} replies, ${found.length} broken promises, ${((Date.now() - started) / 1000).toFixed(0)} s`);
const byRule = new Map<string, Found[]>();
for (const b of found) {
  const rule = b.rule.replace(/"[^"]+"|\d+ × .*(?= without)|^.*(?= is not for)/, "…");
  byRule.set(rule, [...(byRule.get(rule) ?? []), b]);
}
for (const [rule, list] of [...byRule].sort((a, b) => b[1].length - a[1].length)) {
  const shortest = list.toSorted((a, b) => a.talk.length - b.talk.length)[0]!;
  console.log(`\n${list.length} × ${rule}`);
  if (flags.verbose) console.log([`${shortest.rule} (seed ${shortest.seed})`, ...shortest.talk].map((l) => `   ${l.slice(0, 420)}`).join("\n"));
}
if (flags.save) writeFileSync("evals/results/talks.json", `${JSON.stringify({ conversations: held, replies: held * TURNS, first_seed: seed, heard_by: "a third by the rules, a third by one listener with the slips of real models, a third by three that mishear on purpose", broken_promises: found.length }, null, 2)}\n`);
process.exit(found.length ? 1 : 0);
