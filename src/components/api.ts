import type { z } from "zod";
import type { cartOutput, orderOutput, previewOutput, searchOutput } from "@/contracts";
import type { Later } from "@/agent/memory";
import type { GenieEvent } from "@/agent/types";
import type { Allergen, Diet } from "@/domain/diet";

export type Cart = z.infer<typeof cartOutput>;
export type { Later };
export type Order = z.infer<typeof orderOutput>;
export type Preview = z.infer<typeof previewOutput>;
export type SearchResult = z.infer<typeof searchOutput>;
export type Profile = {
  email: string; name: string; diet: Diet; allergens: Allergen[]; budget: number | null;
  address_line: string; city: string; lat: number; lng: number; is_guest: boolean;
};
export type Group = {
  id: string;
  expires_at: string;
  guests: { name: string; diet: Diet; allergens: Allergen[]; added: { dish_id: string; name: string; quantity: number }[] }[];
} | null;

export { rupees } from "@/domain/money";

export async function api<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  }).catch(() => {
    throw new Error("Can't reach Twiggy. Check your connection and try again.");
  });
  const data = (await response.json().catch(() => null)) as any;
  if (!response.ok) throw new Error(data?.error?.message ?? "Something went wrong. Please try again.");
  return data as T;
}

/** Sends one chat message and hands over Genie's events as they arrive. */
export async function streamChat(message: string, onEvent: (event: GenieEvent) => void): Promise<void> {
  const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
  if (!response.ok || !response.body) {
    const data = (await response.json().catch(() => null)) as any;
    throw new Error(data?.error?.message ?? "Genie can't answer right now. Please try again.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith("data: ")) onEvent(JSON.parse(part.slice(6)) as GenieEvent);
  }
}
