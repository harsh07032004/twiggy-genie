import { eq } from "drizzle-orm";
import { chats } from "@/db/schema";
import type { Allergen } from "@/domain/diet";
import type { Ctx } from "@/services/context";
import type { Reading } from "./reading";
import type { ChatMessage } from "./types";

/** Something Genie offered that the user can pick by number, by name or with a tap. */
export type Offer =
  | { kind: "dish"; label: string; dish_id: string; quantity: number; new_ticket: boolean }
  | { kind: "restaurant"; label: string; name: string };

/** One way to understand an unclear message, ready to be carried out once the user picks it. */
export type Meaning = { label: string; reading: Reading };

/**
 * What Genie remembers between two messages, as plain data. It is written by code after every reply, so what
 * "yes" or "the second one" refers to never depends on a language model reading its own chat history.
 */
export type Memory = {
  /** The confirmation id behind the preview the user is looking at. Gone as soon as they talk about something else. */
  confirmation: string | null;
  /** Genie asked whether to cancel the running order. */
  asked_to_cancel: boolean;
  offers: Offer[];
  meanings: Meaning[];
  /** Allergies said in the chat. The shop enforces them like the ones on the profile, until a new chat starts. */
  avoid: Allergen[];
};
export const BLANK: Memory = { confirmation: null, asked_to_cancel: false, offers: [], meanings: [], avoid: [] };

const MAX_HISTORY = 40;

export async function loadChat(ctx: Ctx, userId: string): Promise<{ messages: ChatMessage[]; memory: Memory }> {
  const [row] = await ctx.db.select().from(chats).where(eq(chats.userId, userId));
  return { messages: row?.messages ?? [], memory: row?.memory ?? BLANK };
}

export async function resetChat(ctx: Ctx, userId: string): Promise<void> {
  await ctx.db.delete(chats).where(eq(chats.userId, userId));
}

export async function saveChat(ctx: Ctx, userId: string, messages: ChatMessage[], memory: Memory): Promise<void> {
  // Cut only at a user message, so a tool result is never separated from its call.
  let kept = messages;
  if (messages.length > MAX_HISTORY) {
    const start = messages.findIndex((m, i) => i >= messages.length - MAX_HISTORY && m.role === "user");
    if (start > 0) kept = messages.slice(start);
  }
  const values = { messages: kept, memory, updatedAt: ctx.now() };
  await ctx.db.insert(chats).values({ userId, ...values }).onConflictDoUpdate({ target: chats.userId, set: values });
}
