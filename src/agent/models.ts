import type { ChatModel, Completion, ToolCall } from "./types";

/**
 * MODEL CHAIN
 *
 * Gemini, Groq and OpenRouter all speak the OpenAI chat format, so one small client covers them.
 * If one is rate limited or down, the next takes over in the same turn. The rule-based planner is
 * always last, so Genie keeps working even with no key and no quota.
 */
type Provider = { name: string; baseUrl: string; apiKey: string; model: string };

export function providersFromEnv(env: NodeJS.ProcessEnv = process.env): Provider[] {
  const all: Record<string, Provider | null> = {
    gemini: provider("gemini", "https://generativelanguage.googleapis.com/v1beta/openai", env.GEMINI_API_KEY, env.GEMINI_MODEL),
    groq: provider("groq", "https://api.groq.com/openai/v1", env.GROQ_API_KEY, env.GROQ_MODEL),
    openrouter: provider("openrouter", "https://openrouter.ai/api/v1", env.OPENROUTER_API_KEY, env.OPENROUTER_MODEL),
  };
  const order = (env.LLM_ORDER ?? "gemini,groq,openrouter").split(",").map((s) => s.trim());
  return order.flatMap((name) => all[name] ?? []);
}

function provider(name: string, baseUrl: string, apiKey?: string, model?: string): Provider | null {
  if (!apiKey) return null;
  if (!model) {
    console.warn(`${name}: API key is set but ${name.toUpperCase()}_MODEL is not, so it is skipped.`);
    return null;
  }
  return { name, baseUrl, apiKey, model };
}

export class ProviderError extends Error {
  constructor(message: string, readonly started: boolean) {
    super(message);
  }
}

const FIRST_BYTE_TIMEOUT = 20_000;

export function openAiModel(p: Provider): ChatModel {
  const name = `${p.name}/${p.model}`;
  return {
    name,
    async complete({ messages, tools, onText, signal }): Promise<Completion> {
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), FIRST_BYTE_TIMEOUT);
      let started = false;
      try {
        const response = await fetch(`${p.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.apiKey}` },
          body: JSON.stringify({ model: p.model, messages, tools: tools.length ? tools : undefined, temperature: 0.2, stream: true, stream_options: { include_usage: true } }),
          signal: AbortSignal.any([signal, timeout.signal]),
        });
        if (!response.ok || !response.body) {
          throw new ProviderError(`${name} answered ${response.status}: ${(await response.text()).slice(0, 200)}`, false);
        }
        const result: Completion = { text: "", toolCalls: [], usage: { input: 0, output: 0 }, model: name };
        const calls: ToolCall[] = [];
        for await (const data of serverSentEvents(response.body)) {
          clearTimeout(timer);
          if (data === "[DONE]") break;
          const chunk = JSON.parse(data);
          if (chunk.error) throw new ProviderError(`${name}: ${JSON.stringify(chunk.error).slice(0, 200)}`, started);
          if (chunk.usage) result.usage = { input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0 };
          const delta = chunk.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.content) {
            started = true;
            result.text += delta.content;
            onText(delta.content);
          }
          for (const part of delta.tool_calls ?? []) {
            const index = part.index ?? calls.length;
            const call = (calls[index] ??= { id: part.id ?? `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name: "", arguments: "" } });
            if (part.id) call.id = part.id;
            if (part.function?.name) call.function.name += part.function.name;
            if (part.function?.arguments) call.function.arguments += part.function.arguments;
            if (part.extra_content) call.extra_content = part.extra_content;
          }
        }
        result.toolCalls = calls.filter((c) => c?.function.name);
        if (!result.text.trim() && result.toolCalls.length === 0) throw new ProviderError(`${name} returned an empty answer`, false);
        return result;
      } catch (error) {
        if (signal.aborted) throw error;
        throw error instanceof ProviderError ? error : new ProviderError(`${name}: ${(error as Error).message}`, started);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

async function* serverSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const bytes of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(bytes, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
}

const COOL_DOWN = 45_000;
const restingUntil = new Map<string, number>();

/** Tries each model in turn. A model that just failed rests for a while so users don't wait on it again. */
export function chain(models: readonly ChatModel[]): ChatModel {
  return {
    name: models.map((m) => m.name).join(" → "),
    async complete(request) {
      const last = models.at(-1)!;
      for (const model of models) {
        if (model !== last && (restingUntil.get(model.name) ?? 0) > Date.now()) continue;
        try {
          return await model.complete(request);
        } catch (error) {
          if (request.signal.aborted || model === last) throw error;
          console.warn(`Falling back: ${(error as Error).message}`);
          restingUntil.set(model.name, Date.now() + COOL_DOWN);
        }
      }
      throw new Error("No model is available.");
    },
  };
}
