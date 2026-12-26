import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { type Allergen, ALLERGENS } from "@/domain/diet";
import { buildMcpServer } from "@/mcp/server";
import { type CartView, cartView, loadCart } from "@/services/cart";
import { type Ctx, loadUser } from "@/services/context";
import { listOrders } from "@/services/orders";
import { tasteOf } from "@/services/search";
import { isYes, wantsCancel } from "./intent";
import { loadChat, type Memory, type Offer, saveChat } from "./memory";
import { listen } from "./panel";
import { askAboutAllergy, askWhichMeaning, type Move, plan, resolve, type Result, type Say, type Turn } from "./plan";
import type { Scene } from "./reading";
import { speak, talk } from "./talk";
import { addUsage, type Brain, type ChatMessage, type GenieEvent, type ToolSpec, type Usage } from "./types";

const MAX_STEPS = 14;
/** All a language model may ever touch on its own. */
const READ_ONLY = new Set(["search_restaurants", "get_menu", "view_cart", "track_order"]);

export type Tools = {
  specs: ToolSpec[];
  /** Calls one tool, shows it to the user, and writes it into the history. */
  run(name: string, args: Record<string, unknown>, by: "planner" | "model"): Promise<Result>;
};

/**
 * CODE GUARDS on Genie's own tool calls. The shop already refuses unsafe dishes and unknown confirmations;
 * these add what only the chat knows: what this user was shown, and what they just said.
 */
function guard(tool: string, args: Record<string, unknown>, by: "planner" | "model", text: string, before: Memory): string | null {
  if (by === "model" && !READ_ONLY.has(tool)) return "A language model may look things up, but it can't change a ticket or an order.";
  if (tool === "place_order") {
    if (!before.confirmation || args.confirmation_id !== before.confirmation) return "The user has not seen this preview yet. Show it and wait for their answer.";
    if (!isYes(text)) return "The user's last message is not a clear yes. Ask them to confirm.";
  }
  if (tool === "cancel_order" && !wantsCancel(text) && !before.asked_to_cancel) return "The user did not ask to cancel. Ask them first.";
  return null;
}

/** One user message in, a stream of events out. */
export async function runTurn(
  ctx: Ctx,
  userId: string,
  text: string,
  emit: (event: GenieEvent) => void,
  options: { brain: Brain; signal?: AbortSignal },
): Promise<{ reply: string; messages: ChatMessage[]; memory: Memory; usage: Usage }> {
  const started = Date.now();
  const { brain } = options;
  const signal = options.signal ?? new AbortController().signal;
  const [{ messages: history, memory: before }, orders] = await Promise.all([loadChat(ctx, userId), listOrders(ctx, userId, 1)]);
  let cart = cartView(await loadCart(ctx, userId));

  // 1. LISTEN. The panel votes on what the message means.
  const scene: Scene = {
    text,
    lastReply: history.findLast((m) => m.role === "assistant" && !m.tool_calls)?.content ?? null,
    cart: cart.items.map(({ name, quantity }) => ({ name, quantity })),
    options: before.meanings.length ? before.meanings.map((m) => m.label) : before.offers.map((o) => o.label),
    awaitingYes: before.confirmation !== null || before.meanings.length > 0 || before.offers.length > 0,
    orderRunning: !!orders[0] && orders[0].status !== "DELIVERED" && orders[0].status !== "CANCELLED",
  };
  const heard = await listen(brain, scene, signal);
  emit({ type: "panel", panel: heard.panel });
  let usage = heard.usage;

  // An allergy counts from this moment on, for every tool and every later message in this chat.
  const reading = resolve(heard.reading, before);
  const isNew = reading === heard.reading;
  const avoid = ALLERGENS.filter((a) => (before.avoid.includes(a) || reading.avoid.includes(a)) && !reading.allow?.includes(a));
  if (avoid.join() !== before.avoid.join()) {
    await saveChat(ctx, userId, history, { ...before, avoid });
    cart = cartView(await loadCart(ctx, userId));
  }
  const doubt = isNew ? heard.doubt.filter((a) => !before.avoid.includes(a)) : [];

  // 2. ACT. The planner carries the reading out, one tool call at a time.
  // Genie is an ordinary MCP client of our own server, connected in memory instead of over HTTP.
  const server = buildMcpServer(ctx, userId);
  const client = new Client({ name: "genie", version: "2.0.0" }, { jsonSchemaValidator: new CfWorkerJsonSchemaValidator() });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  try {
    const messages: ChatMessage[] = [...history, { role: "user", content: text }];
    const turn: Turn = { reading, scene, cart, memory: before, results: [] };
    const tools: Tools = {
      specs: (await client.listTools()).tools.filter((t) => READ_ONLY.has(t.name)).map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: withoutSchemaTag(t.inputSchema) } })),
      async run(name, args, by) {
        const id = `call_${crypto.randomUUID().slice(0, 8)}`;
        emit({ type: "tool_start", id, name, args });
        const t0 = Date.now();
        const refusal = guard(name, args, by, text, before);
        const content = refusal ? JSON.stringify({ error: { code: "REFUSED_BY_GENIE", message: refusal } }) : await callTool(client, name, args);
        const data = JSON.parse(content);
        emit({ type: "tool_end", id, name, ok: !data.error, summary: summarise(name, data), result: data, ms: Date.now() - t0 });
        messages.push({ role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, { role: "tool", tool_call_id: id, name, content });
        const result: Result = { name, args, data, error: data.error ?? null };
        turn.results.push(result);
        return result;
      },
    };

    const execute = async (): Promise<Say> => {
      for (let step = 0; step < MAX_STEPS; step++) {
        const move: Move = plan(turn);
        if ("say" in move) return move;
        await tools.run(move.call, move.args, "planner");
      }
      return { say: "Sorry, I got stuck on that one. Could you say it another way?" };
    };

    // 3. SPEAK. Open questions go to a language model that can only look; everything else has a reply built from data.
    let [move, spokenBy, corrected]: [Say, string, boolean] = [{ say: "" }, "code", false];
    const isOpen = turn.reading.act === "chat" && !turn.reading.avoid.length;
    if (doubt.length) {
      move = askAboutAllergy(doubt, reading);
    } else if (heard.unsure && isNew) {
      move = askWhichMeaning(heard.rivals, scene);
    } else if (isOpen && brain.talker) {
      const [user, taste] = await Promise.all([loadUser(ctx, userId), tasteOf(ctx, userId)]);
      const answer = await talk(brain.talker, { onScreen: JSON.stringify({ ticket: cart.items, restaurant: cart.restaurant?.name ?? null, options: scene.options }), user, taste, now: ctx.now(), history, text, tools, emit, signal }).catch((error: Error) => {
        if (signal.aborted) throw error;
        console.warn(`The talker failed: ${error.message}`);
        return null;
      });
      if (answer) {
        usage = addUsage(usage, answer.usage);
        corrected = answer.corrected;
        if (answer.text) [move, spokenBy] = [{ say: answer.text, offers: offersIn(answer.text, turn) }, answer.model];
      }
      if (!move.say) {
        turn.results = [];
        emit({ type: "replace", text: "" });
      }
    }
    if (!move.say) {
      move = await execute();
      const spoken = await speak(brain.talker, move.say, text, signal);
      usage = addUsage(usage, spoken.usage);
      if (spoken.by) spokenBy = spoken.by;
      move = { ...move, say: spoken.text };
    }
    if (spokenBy === "code" || !isOpen) for (const word of move.say.split(/(?<=\s)/)) emit({ type: "text", delta: word });

    const memory: Memory = {
      confirmation: confirmationIn(turn.results),
      asked_to_cancel: move.asked_to_cancel ?? false,
      offers: move.offers ?? [],
      meanings: move.meanings ?? [],
      avoid,
    };
    const choices = memory.meanings.length ? memory.meanings.map((m) => m.label) : memory.offers.map((o) => o.label);
    if (choices.length) emit({ type: "choices", choices: choices.map((label, i) => ({ label, say: `Option ${i + 1}` })) });

    messages.push({ role: "assistant", content: move.say });
    await saveChat(ctx, userId, messages, memory);
    emit({ type: "done", avoid, spoken_by: spokenBy, tool_calls: turn.results.length, usage, ms: Date.now() - started, corrected });
    return { reply: move.say, messages, memory, usage };
  } finally {
    await client.close();
    await server.close();
  }
}

/** The preview (or second question) that this reply ends on. The next message may answer it; later ones may not. */
function confirmationIn(results: readonly Result[]): string | null {
  const last = results.findLast((r) => !r.error && (r.name === "preview_order" || r.name === "place_order"));
  return (last?.data as { confirmation_id?: string | null } | undefined)?.confirmation_id ?? null;
}

/** When a language model names dishes it looked up, they become options too, in the order it named them. */
function offersIn(reply: string, turn: Turn): Offer[] {
  const seen = turn.results.filter((r) => r.name === "search_restaurants" && !r.error).flatMap((r) => (r.data as { restaurants: { name: string; dishes: { dish_id: string; name: string; price: number }[] }[] }).restaurants.flatMap((x) => x.dishes.map((d) => ({ ...d, restaurant: x.name }))));
  const here = turn.cart.restaurant?.name ?? null;
  const named = seen.filter((d) => reply.includes(d.name) && reply.includes(d.restaurant)).sort((a, b) => reply.indexOf(a.name) - reply.indexOf(b.name));
  return named.filter((d, i) => named.findIndex((x) => x.dish_id === d.dish_id) === i).slice(0, 4).map((d) => ({ kind: "dish", label: `${d.name} from ${d.restaurant}, ₹${d.price}`, dish_id: d.dish_id, quantity: 1, new_ticket: here !== null && here !== d.restaurant }));
}

function summarise(name: string, data: Record<string, any>): string {
  if (data.error) return data.error.message;
  switch (name) {
    case "search_restaurants":
      return data.did_you_mean.length ? "No restaurant with that name" : `${data.total_matching_dishes} matching dishes${data.hidden_for_safety.length ? `, ${data.hidden_for_safety.length} kinds hidden for your safety` : ""}`;
    case "get_menu":
      return `${data.dishes.length} dishes suit you, ${data.not_suitable_for_you.length} don't`;
    case "preview_order":
      return `Total ₹${data.total}. Waiting for your yes`;
    case "place_order":
      return data.status === "ORDER_PLACED" ? "Order placed" : "Above ₹2,000, so asking again";
    case "track_order":
    case "cancel_order":
      return data.status.replaceAll("_", " ").toLowerCase();
    default:
      return `${data.items.length} item${data.items.length === 1 ? "" : "s"}, ₹${data.total}`;
  }
}

async function callTool(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  try {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("");
    try {
      JSON.parse(text);
      return text;
    } catch {
      return JSON.stringify({ error: { code: "INVALID_INPUT", message: text } });
    }
  } catch (error) {
    return JSON.stringify({ error: { code: "INVALID_INPUT", message: (error as Error).message } });
  }
}

/** Some providers reject the $schema keyword. */
function withoutSchemaTag(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = schema;
  return rest;
}

/** What the web app needs to redraw a conversation after a reload. */
export async function chatView(ctx: Ctx, userId: string): Promise<{ cart: CartView; avoid: Allergen[]; messages: { role: "user" | "assistant"; content: string }[] }> {
  const [{ messages, memory }, cart] = await Promise.all([loadChat(ctx, userId), loadCart(ctx, userId)]);
  return {
    cart: cartView(cart),
    avoid: memory.avoid,
    messages: messages.flatMap((m): { role: "user" | "assistant"; content: string }[] => (m.role === "user" || (m.role === "assistant" && m.content && !m.tool_calls) ? [{ role: m.role, content: m.content }] : [])),
  };
}
