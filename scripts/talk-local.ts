/** Prints a conversation with the rules alone. Usage: tsx scripts/talk-local.ts '{"city":"Mumbai"}' "pani puri" "yes" */
import { RULES_ONLY } from "@/agent/brain";
import { runTurn } from "@/agent/genie";
import { loadChat } from "@/agent/memory";
import { testShop } from "../tests/helpers";

const [profile, ...lines] = process.argv.slice(2);
const shop = await testShop();
const user = await shop.user(JSON.parse(profile!));
for (const line of lines) {
  const { memory } = await loadChat(shop.ctx, user);
  // "#2" taps the second choice.
  const tap = /^#(\d)$/.exec(line)?.[1];
  const label = tap && (memory.meanings[Number(tap) - 1]?.label ?? memory.offers[Number(tap) - 1]?.label);
  console.log(`\n> ${tap ? `[taps] ${label}` : line}`);
  await runTurn(shop.ctx, user, tap ? `Option ${tap}` : line, (e) => {
    if (e.type === "panel") console.log(`  heard: ${e.panel.heard}`);
    if (e.type === "tool_end") console.log(`  ${e.ok ? "ok" : "NO"} ${e.name}: ${e.summary}`);
    if (e.type === "choices") console.log(`  choices: ${e.choices.map((c) => c.label).join(" | ")}`);
  }, { brain: RULES_ONLY }).then((r) => console.log(`  ${r.reply}`));
}
shop.close();
