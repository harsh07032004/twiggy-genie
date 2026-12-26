import type { ChatModel, Completion, ToolCall } from "./types";

/**
 * MODELS
 *
 * Workers AI, Gemini, Groq and OpenRouter all speak the OpenAI chat format, so one parser reads them all.
 * Workers AI needs no key: it is a binding of the Worker and free up to 10,000 "neurons" a day.
 */
type Request = Parameters<ChatModel["complete"]>[0];
/** US dollars per million tokens. */
type Price = { input: number; output: number };

export class ModelError extends Error {}
/** The model is up, it just said nothing useful this once. No reason to leave it out of the next message. */
export class BadAnswer extends ModelError {}

/** The free models we use. Prices from developers.cloudflare.com/workers-ai/platform/pricing, December 2026. */
export const WORKERS_AI = {
  gemma: { id: "@cf/google/gemma-4-26b-a4b-it", price: { input: 0.1, output: 0.3 }, options: { chat_template_kwargs: { enable_thinking: false } } },
  glm: { id: "@cf/zai-org/glm-4.7-flash", price: { input: 0.06, output: 0.4 }, options: { chat_template_kwargs: { enable_thinking: false } } },
  "gpt-oss": { id: "@cf/openai/gpt-oss-20b", price: { input: 0.2, output: 0.3 }, options: { reasoning_effort: "low" } },
  mistral: { id: "@cf/mistralai/mistral-small-3.1-24b-instruct", price: { input: 0.351, output: 0.555 }, options: {} },
  llama: { id: "@cf/meta/llama-3.1-8b-instruct-fp8-fast", price: { input: 0.045, output: 0.384 }, options: {} },
  granite: { id: "@cf/ibm-granite/granite-4.0-h-micro", price: { input: 0.017, output: 0.112 }, options: {} },
} as const satisfies Record<string, { id: string; price: Price; options: object }>;
export type WorkersAiName = keyof typeof WORKERS_AI;

type AiBinding = { run(model: never, input: never, options?: never): Promise<unknown> };

export function workersAi(ai: AiBinding, name: WorkersAiName): ChatModel {
  const { id, price, options } = WORKERS_AI[name];
  return {
    name,
    async complete(request) {
      const body = { ...bodyOf(request), ...options, ...(request.schema ? { response_format: { type: "json_schema", json_schema: request.schema } } : {}) };
      const answer = await untilAborted(ai.run(id as never, body as never), request.signal, name);
      return body.stream ? fromStream(answer as ReadableStream<Uint8Array>, name, price, request) : fromJson(answer as ChatResponse, name, price);
    },
  };
}

type Provider = { name: string; baseUrl: string; apiKey: string; model: string };
type Env = Record<string, unknown>;

/** Extra models, only when both a key and a model name are set. Nothing depends on them. */
export function providersFrom(env: Env): Provider[] {
  const provider = (name: string, baseUrl: string): Provider[] => {
    const [apiKey, model] = [env[`${name.toUpperCase()}_API_KEY`], env[`${name.toUpperCase()}_MODEL`]];
    return typeof apiKey === "string" && typeof model === "string" && apiKey && model ? [{ name, baseUrl, apiKey, model }] : [];
  };
  return [
    ...provider("gemini", "https://generativelanguage.googleapis.com/v1beta/openai"),
    ...provider("groq", "https://api.groq.com/openai/v1"),
    ...provider("openrouter", "https://openrouter.ai/api/v1"),
  ];
}

export function openAiModel(p: Provider): ChatModel {
  return {
    name: p.name,
    async complete(request) {
      const body = { model: p.model, ...bodyOf(request), ...(request.schema ? { response_format: { type: "json_object" } } : {}) };
      const response = await fetch(`${p.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.apiKey}` },
        body: JSON.stringify(body),
        signal: request.signal,
      });
      if (!response.ok || !response.body) throw new ModelError(`${p.name} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
      const free = { input: 0, output: 0 };
      return body.stream ? fromStream(response.body, p.name, free, request) : fromJson((await response.json()) as ChatResponse, p.name, free);
    },
  };
}

const bodyOf = ({ messages, tools, maxTokens, onText }: Request) => ({
  messages,
  temperature: onText ? 0.2 : 0,
  max_tokens: maxTokens ?? 700,
  ...(tools?.length ? { tools } : {}),
  ...(onText ? { stream: true, stream_options: { include_usage: true } } : { stream: false }),
});

type RawUsage = { prompt_tokens?: number; completion_tokens?: number };
type RawCall = { id?: string; index?: number; function?: { name?: string; arguments?: string }; extra_content?: unknown };
type ChatResponse = { choices?: { message?: { content?: string | null; tool_calls?: RawCall[] | null } }[]; usage?: RawUsage };

function costOf(usage: RawUsage | undefined, price: Price) {
  const [input, output] = [usage?.prompt_tokens ?? 0, usage?.completion_tokens ?? 0];
  return { input, output, usd: (input * price.input + output * price.output) / 1e6 };
}
const newCallId = () => `call_${crypto.randomUUID().slice(0, 8)}`;

function finished(result: Completion): Completion {
  if (!result.text.trim() && result.toolCalls.length === 0) throw new BadAnswer(`${result.model} returned an empty answer`);
  return result;
}

function fromJson(data: ChatResponse, name: string, price: Price): Completion {
  const message = data.choices?.[0]?.message;
  const toolCalls = (message?.tool_calls ?? []).map((c): ToolCall => ({ id: c.id ?? newCallId(), type: "function", function: { name: c.function?.name ?? "", arguments: c.function?.arguments ?? "{}" } }));
  return finished({ text: message?.content ?? "", toolCalls, usage: costOf(data.usage, price), model: name });
}

async function fromStream(body: ReadableStream<Uint8Array>, name: string, price: Price, { onText, signal }: Request): Promise<Completion> {
  const result: Completion = { text: "", toolCalls: [], usage: { input: 0, output: 0, usd: 0 }, model: name };
  const calls: ToolCall[] = [];
  for await (const data of serverSentEvents(body, signal, name)) {
    if (data === "[DONE]") break;
    const chunk = JSON.parse(data);
    if (chunk.error) throw new ModelError(`${name}: ${JSON.stringify(chunk.error).slice(0, 200)}`);
    if (chunk.usage) result.usage = costOf(chunk.usage, price);
    const delta = chunk.choices?.[0]?.delta as { content?: string; tool_calls?: RawCall[] } | undefined;
    if (delta?.content) {
      result.text += delta.content;
      onText?.(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const index = part.index ?? calls.length;
      const call = (calls[index] ??= { id: part.id ?? newCallId(), type: "function", function: { name: "", arguments: "" } });
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      if (part.extra_content) call.extra_content = part.extra_content;
    }
  }
  result.toolCalls = calls.filter((c) => c?.function.name);
  return finished(result);
}

/** Every read has to beat the deadline. A stream that opens and then says nothing would otherwise be waited for. */
async function* serverSentEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal, name: string): AsyncGenerator<string> {
  let buffer = "";
  const decoder = new TextDecoder();
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await untilAborted(reader.read(), signal, name);
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line.startsWith("data:")) yield line.slice(5).trim();
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal, name: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new ModelError(`${name} was too slow`));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

const COOL_DOWN = 45_000;
const restingUntil = new Map<string, number>();
export const isResting = (name: string) => (restingUntil.get(name) ?? 0) > Date.now();
/** A model that just failed rests for a while, so the next users don't wait for it again. */
export const rest = (name: string) => void restingUntil.set(name, Date.now() + COOL_DOWN);

/** How long a model may stay silent while another one is waiting to help. */
const FIRST_WORD = 4000;

/** Tries each model in turn, within the same reply. */
export function chain(models: readonly ChatModel[]): ChatModel {
  return {
    name: models.map((m) => m.name).join(" → "),
    async complete(request) {
      let problem: unknown = new ModelError("No model is available.");
      for (const model of models) {
        if (isResting(model.name)) continue;
        const silence = new AbortController();
        const timer = model === models.at(-1) ? undefined : setTimeout(() => silence.abort(), FIRST_WORD);
        let begun = false;
        const onText = request.onText && ((delta: string) => {
          begun = true;
          clearTimeout(timer);
          request.onText!(delta);
        });
        try {
          return await model.complete({ ...request, signal: AbortSignal.any([request.signal, silence.signal]), onText });
        } catch (error) {
          console.warn(`Falling back: ${(error as Error).message}`);
          rest(model.name);
          // Half an answer is on screen already. Starting another one below it would be worse than none.
          if (request.signal.aborted || begun) throw error;
          problem = error;
        } finally {
          clearTimeout(timer);
        }
      }
      throw problem;
    },
  };
}
