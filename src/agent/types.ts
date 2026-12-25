export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Opaque provider data (Gemini's thought signature) that must be sent back unchanged. */
  extra_content?: unknown;
};

/** The OpenAI chat format, which Gemini, Groq and OpenRouter all accept. */
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type Usage = { input: number; output: number };
export type Completion = { text: string; toolCalls: ToolCall[]; usage: Usage; model: string };

export interface ChatModel {
  readonly name: string;
  complete(request: { messages: ChatMessage[]; tools: ToolSpec[]; onText: (delta: string) => void; signal: AbortSignal }): Promise<Completion>;
}

export type GenieEvent =
  | { type: "text"; delta: string }
  /** The reply failed the truth check: show this instead of what was streamed. */
  | { type: "replace"; text: string }
  | { type: "tool_start"; id: string; name: string; args: unknown }
  | { type: "tool_end"; id: string; name: string; ok: boolean; summary: string; result: unknown; ms: number }
  | { type: "done"; model: string; steps: number; tool_calls: number; usage: Usage; ms: number; gate: string; corrected: boolean }
  | { type: "error"; message: string };
