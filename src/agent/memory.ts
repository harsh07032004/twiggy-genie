import { eq } from "drizzle-orm";
import { chats } from "@/db/schema";
import type { Allergen, Diet } from "@/domain/diet";
import type { Ctx } from "@/services/context";
import type { Reading } from "./reading";
import type { ChatMessage } from "./types";

/** Something Genie offered that the user can pick by number, by name or with a tap. */
export type Offer =
  | { kind: "dish"; label: string; name: string; restaurant: string; price: number; dish_id: string; quantity: number; allergens: Allergen[]; /** Dishes that leave the ticket when this is picked. */ gone?: string[] }
  | { kind: "restaurant"; label: string; name: string };

/**
 * A second order that waits its turn. An order comes from one restaurant, so "pani puri and biryani" can need two.
 * It holds no permission: when its turn comes it goes through the shop's checks and gets its own preview and its own yes.
 */
export type Later = { restaurant: string; items: { dish_id: string; name: string; quantity: number; price: number; allergens: Allergen[] }[] };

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
  /** The last reply was "which one?", so a bare "yes" is no answer to it. */
  which: boolean;
  /** The last reply asked what the user meant. Genie never asks that twice in a row. */
  asked: boolean;
  /** Orders from other restaurants that come after this one. */
  later: Later[];
  /** The dishes Genie's last change was about, so "no, I meant ..." undoes exactly that. */
  touched: string[];
  /** What led to the list on screen, and which dishes were in it. "Show me more" goes on from here. */
  more: { reading: Reading; shown: string[] } | null;
  /** Allergies said in the chat. The shop enforces them like the ones on the profile, until a new chat starts. */
  avoid: Allergen[];
  /** "I'm vegetarian today", "one of us is Jain": the same for a diet. It can only be stricter than the profile. */
  diet: Diet | null;
};
export const BLANK: Memory = { confirmation: null, asked_to_cancel: false, offers: [], meanings: [], which: false, asked: false, later: [], touched: [], more: null, avoid: [], diet: null };

const MAX_HISTORY = 40;

export async function loadChat(ctx: Ctx, userId: string): Promise<{ messages: ChatMessage[]; memory: Memory }> {
  const [row] = await ctx.db.select().from(chats).where(eq(chats.userId, userId));
  return { messages: row?.messages ?? [], memory: { ...BLANK, ...row?.memory } };
}

/** A new chat forgets the conversation. The ticket and the order that waits behind it stay. */
export async function resetChat(ctx: Ctx, userId: string): Promise<void> {
  const { memory } = await loadChat(ctx, userId);
  await saveChat(ctx, userId, [], { ...BLANK, later: memory.later });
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
