import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type WorkersAiName, workersAi } from "@/agent/models";
import type { ChatModel, Completion } from "@/agent/types";

type Recording = { text: string; ms: number; usage: Completion["usage"] };
const file = new URL("./recordings.json", import.meta.url);

/**
 * Keeps every raw model answer, so scoring is free, repeatable and works without an account. Answers are stored under
 * the exact prompt: changing the prompt makes them stale, changing the grounding or the vote doesn't.
 */
export async function openRecorder(record: boolean, names: readonly WorkersAiName[]) {
  const recordings: Record<string, Record<string, Recording>> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  let live: Partial<Record<string, ChatModel>> = {};
  let dispose = async () => {};
  if (record) {
    const { getPlatformProxy } = await import("wrangler");
    const proxy = await getPlatformProxy<{ AI: Ai }>({ configPath: "evals/wrangler.jsonc", remoteBindings: true });
    live = Object.fromEntries(names.map((name) => [name, workersAi(proxy.env.AI, name)]));
    dispose = proxy.dispose;
  }
  const times = new Map<string, number>();
  return {
    /** How long this model took for a phrase that was just read. */
    ms: (name: string, text: string) => times.get(`${name} ${JSON.stringify(text)}`) ?? 0,
    model: (name: WorkersAiName): ChatModel => ({
      name,
      async complete(request) {
        const id = createHash("sha256").update(JSON.stringify(request.messages)).digest("hex").slice(0, 16);
        let hit = recordings[name]?.[id];
        if (!hit) {
          if (!live[name]) throw new Error(`No recording of ${name} for this phrase. Run with --record.`);
          const started = Date.now();
          const answer = await live[name].complete(request);
          hit = { text: answer.text, ms: Date.now() - started, usage: answer.usage };
          (recordings[name] ??= {})[id] = hit;
        }
        times.set(`${name} ${request.messages.at(-1)!.content.split("Message: ").at(-1)}`, hit.ms);
        return { text: hit.text, toolCalls: [], usage: hit.usage, model: name };
      },
    }),
    async close() {
      await dispose();
      if (record) writeFileSync(file, `${JSON.stringify(recordings, null, 1)}\n`);
    },
  };
}
