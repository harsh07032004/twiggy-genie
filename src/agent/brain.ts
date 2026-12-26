import { llmReader } from "./llm-reader";
import { chain, openAiModel, providersFrom, type WorkersAiName, workersAi } from "./models";
import type { Brain } from "./types";

/**
 * Who sits on the panel. The rules always do. These two were picked on the dev phrases (npm run eval:listen):
 * they come from different companies, make different mistakes, and one of them is fast.
 */
export const READERS: WorkersAiName[] = ["gemma", "gpt-oss"];
const TALKERS: WorkersAiName[] = ["gemma", "glm"];

type AiBinding = Parameters<typeof workersAi>[0];

/** Without the AI binding (local development without a Cloudflare login) and without keys, Genie runs on rules alone. */
export function brainFrom(env: { AI?: unknown; VERSION?: { id: string } }): Brain {
  const ai = env.AI as AiBinding | undefined;
  const extra = providersFrom(env as Record<string, unknown>).map(openAiModel);
  const talkers = [...(ai ? TALKERS.map((name) => workersAi(ai, name)) : []), ...extra];
  return {
    readers: ai ? READERS.map((name) => llmReader(workersAi(ai, name))) : extra.map((m) => llmReader(m)),
    talker: talkers.length ? chain(talkers) : null,
    version: env.VERSION?.id,
    dailyUsd: Number((env as Record<string, unknown>).DAILY_AI_USD ?? 0.09),
  };
}
export const RULES_ONLY: Brain = { readers: [], talker: null };
