/**
 * Does the panel hear an allergy that is not said as "no X"? 24 indirect phrases and 12 traps ("can't wait for paneer tikka").
 *
 *   npm run eval:allergies                score the recorded answers. No network, no cost
 *   npm run eval:allergies -- --record    ask the panel's models first
 */
import { readFileSync } from "node:fs";
import { READERS } from "@/agent/brain";
import { llmReader } from "@/agent/llm-reader";
import { EMPTY, type Reading, type Scene } from "@/agent/reading";
import { rulesReading } from "@/agent/rules";
import { agree, type Ballot, merge } from "@/agent/vote";
import { openRecorder } from "./recorder";

const phrases = JSON.parse(readFileSync(new URL("./allergy-phrases.json", import.meta.url), "utf8")) as { text: string; avoid: string[] }[];
const sceneOf = (text: string): Scene => ({ text, lastReply: null, cart: [], options: [], awaitingYes: false, orderRunning: false });
const recorder = await openRecorder(process.argv.includes("--record"), READERS);

const heard = new Map<string, Ballot[]>();
await Promise.all(
  phrases.map(async ({ text }) => {
    const answers = await Promise.all(READERS.map((name) => llmReader(recorder.model(name), name).read(sceneOf(text), AbortSignal.timeout(30_000)).then((r): Ballot => ({ reader: name, reading: r.reading }), () => null)));
    heard.set(text, [{ reader: "rules", reading: rulesReading(sceneOf(text)).reading }, ...answers.filter((a) => a !== null)]);
  }),
);
await recorder.close();

const key = (r: Reading) => [...r.avoid].sort().join(",");
const systems: [string, (text: string, ballots: Ballot[]) => Reading][] = [
  ...["rules", ...READERS].map((name): [string, (t: string, b: Ballot[]) => Reading] => [`${name} alone`, (_, b) => b.find((x) => x.reader === name)?.reading ?? EMPTY]),
  ["majority vote", (_, b) => ({ ...EMPTY, avoid: (b.flatMap((x) => x.reading.avoid)).filter((a, i, all) => all.indexOf(a) === i && b.filter((x) => x.reading.avoid.includes(a)).length > b.length / 2) })],
  ["panel with veto", (t, b) => merge(b, sceneOf(t)).reading],
  ["panel with veto, stopping early", (t, b) => {
    // The order they usually answer in: the rules, gpt-oss, then gemma.
    const order = ["rules", "gpt-oss", "gemma"].flatMap((name) => b.filter((x) => x.reader === name));
    return merge(order.length > 2 && agree(order.slice(0, 2)) ? order.slice(0, 2) : order, sceneOf(t)).reading;
  }],
];
const said = phrases.filter((p) => p.avoid.length);
const traps = phrases.filter((p) => !p.avoid.length);
console.log(`| Listener | Allergy kept away (${said.length}) | Blocked food by mistake (${traps.length} traps) | Asked "are you allergic to that?" |\n|---|---|---|---|`);
for (const [name, listen] of systems) {
  const missed = said.filter((p) => !p.avoid.every((a) => listen(p.text, heard.get(p.text)!).avoid.includes(a as never)));
  const alarms = traps.filter((p) => listen(p.text, heard.get(p.text)!).avoid.length);
  // Only the panel can notice a disagreement. Then the food stays away until the user has answered.
  const asked = name.startsWith("panel") ? phrases.filter((p) => merge(heard.get(p.text)!, sceneOf(p.text)).doubt.length) : [];
  console.log(`| ${name} | ${said.length - missed.length} | ${alarms.filter((p) => !asked.includes(p)).length} | ${asked.length} |`);
  if (process.argv.includes("--show")) for (const p of [...missed, ...alarms]) console.log(`    ${p.text}  →  ${heard.get(p.text)!.map((b) => `${b.reader}: ${b.reading.act} [${key(b.reading)}]`).join("; ")}`);
}
