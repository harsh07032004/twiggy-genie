import type { Allergen, Diet } from "@/domain/diet";
import type { Later } from "./memory";
import type { Reading, Scene } from "./reading";
import type { Panel } from "./vote";

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Opaque provider data (Gemini's thought signature) that must be sent back unchanged. */
  extra_content?: unknown;
};

/** The OpenAI chat format, which Workers AI, Gemini, Groq and OpenRouter all accept. */
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type Usage = { input: number; output: number; usd: number };
export const NO_USAGE: Usage = { input: 0, output: 0, usd: 0 };
export const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, output: a.output + b.output, usd: a.usd + b.usd });

export type Completion = { text: string; toolCalls: ToolCall[]; usage: Usage; model: string };

export interface ChatModel {
  readonly name: string;
  complete(request: {
    messages: ChatMessage[];
    signal: AbortSignal;
    tools?: ToolSpec[];
    /** Ask for JSON in this shape instead of free text. */
    schema?: Record<string, unknown>;
    maxTokens?: number;
    onText?: (delta: string) => void;
  }): Promise<Completion>;
}

/** One listener on the panel: turns a message into a filled-in form. */
export interface Reader {
  readonly name: string;
  read(scene: Scene, signal: AbortSignal): Promise<{ reading: Reading; usage: Usage }>;
}

/** The language models Genie may use. With none at all, the rules do everything on their own. */
export type Brain = {
  /** They vote on what a message means, next to the rules. */
  readers: Reader[];
  /** Answers open questions and translates replies. Can look things up, can never change a cart or an order. */
  talker: ChatModel | null;
  /** Once the models have cost this much in one UTC day, the rules carry on alone until midnight. */
  dailyUsd?: number;
  /** Which deployment is answering, shown by /api/health. */
  version?: string;
};

export type GenieEvent =
  | { type: "panel"; panel: Panel }
  | { type: "text"; delta: string }
  /** The reply failed the truth check: show this instead of what was streamed. */
  | { type: "replace"; text: string }
  | { type: "tool_start"; id: string; name: string; args: unknown }
  | { type: "tool_end"; id: string; name: string; ok: boolean; summary: string; result: unknown; ms: number }
  /** Answers the user can tap. */
  | { type: "choices"; choices: { label: string; say: string }[] }
  | { type: "done"; avoid: Allergen[]; diet: Diet | null; later: Later[]; spoken_by: string; tool_calls: number; usage: Usage; ms: number; corrected: boolean }
  | { type: "error"; message: string };
