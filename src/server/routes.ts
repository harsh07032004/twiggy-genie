import { count } from "drizzle-orm";
import { z } from "zod";
import { chatView, runTurn } from "@/agent/genie";
import { resetChat } from "@/agent/memory";
import { RULES_ONLY } from "@/agent/brain";
import { breakIn, breakInScore } from "@/agent/takeover";
import type { Brain, GenieEvent } from "@/agent/types";
import * as c from "@/contracts";
import { dishes, type UserRow } from "@/db/schema";
import { createEvalUser, issueToken, logIn, profileView, revokeToken, signUp, updateProfile } from "@/services/auth";
import { addSpend, spentToday } from "@/services/ai-budget";
import { addToCart, clearCart, updateCartItem, viewCart } from "@/services/cart";
import type { Ctx } from "@/services/context";
import { endGroup, groupOf, guestAdd, guestSearch, guestView, joinGroup, peekGroup, startGroup } from "@/services/group";
import { cancelOrder, listOrders, type OrderView, placeOrder, previewOrder, trackOrder } from "@/services/orders";
import { getMenu, searchRestaurants } from "@/services/search";
import { suggestionsFor } from "@/services/suggestions";
import { currentUser, headerToken, readJson, sessionToken, withSession } from "./http";
import { sseResponse } from "./sse";

export type Call = { ctx: Ctx; brain: Brain; request: Request; id: string; query: Record<string, string> };
type Public = (call: Call) => Promise<unknown>;
type Private = (call: Call & { user: UserRow }) => Promise<unknown>;

/** Anyone can call these. */
export const PUBLIC: Record<string, Public> = {
  "GET /api/health": async ({ ctx, brain }) => {
    const [row] = await ctx.db.select({ n: count() }).from(dishes);
    return { ok: row!.n === 3000, version: brain.version, dishes: row!.n, models: brain.readers.length ? ((await spentToday(ctx)) < (brain.dailyUsd ?? Infinity) ? "awake" : "resting until midnight UTC") : "none" };
  },

  /** Everything the web app needs to draw its first screen. Not being logged in is a normal answer here. */
  "GET /api/me": async ({ ctx, request }) => {
    const user = await currentUser(ctx, request);
    if (!user) return { profile: null };
    const [chat, latest, group] = await Promise.all([chatView(ctx, user.id), listOrders(ctx, user.id, 5), groupOf(ctx, user.id)]);
    const running = latest.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
    return { profile: profileView(user), cart: chat.cart, avoid: chat.avoid, diet: chat.diet, later: chat.later, messages: chat.messages, orders: running, group };
  },

  /** Required by the contest: creates a fresh user with this profile and returns their MCP bearer token. */
  "POST /api/eval/token": async ({ ctx, request }) => ({ token: (await createEvalUser(ctx, await readJson(request, c.evalProfileInput))).token }),

  "POST /api/auth/signup": async ({ ctx, request }) => {
    const user = await signUp(ctx, await readJson(request, c.signupInput));
    return withSession(request, Response.json({ profile: profileView(user) }, { status: 201 }), await issueToken(ctx, user.id, "session", "web"));
  },
  "POST /api/auth/login": async ({ ctx, request }) => {
    const user = await logIn(ctx, await readJson(request, c.loginInput));
    return withSession(request, Response.json({ profile: profileView(user) }), await issueToken(ctx, user.id, "session", "web"));
  },
  /** "Start ordering" without signing up: a fresh throwaway user with the profile from the landing page. */
  "POST /api/auth/demo": async ({ ctx, request }) => {
    const { user } = await createEvalUser(ctx, await readJson(request, c.evalProfileInput), "Your friend");
    return withSession(request, Response.json({ ok: true }), await issueToken(ctx, user.id, "session", "demo"), { forget: true }); // gone when the browser closes
  },
  "POST /api/auth/logout": async ({ ctx, request }) => {
    const token = sessionToken(request);
    if (token) await revokeToken(ctx, token);
    return withSession(request, Response.json({ ok: true }), null);
  },

  /** The visitor plays the evil AI, against the real shop and a throwaway customer. */
  "GET /api/break": async ({ ctx }) => breakInScore(ctx),
  "POST /api/break": async ({ ctx, request }) => breakIn(ctx, await readJson(request, c.breakInput)),

  /** Guests of a group order. Before joining they see who is hosting, afterwards the shared cart. */
  "GET /api/g/:id": async ({ ctx, request, id }) => {
    const token = headerToken(request, "Guest");
    return token ? guestView(ctx, id, token) : peekGroup(ctx, id);
  },
  "POST /api/g/:id/join": async ({ ctx, request, id }) => joinGroup(ctx, id, await readJson(request, c.joinInput)),
  "GET /api/g/:id/search": async ({ ctx, request, id, query }) => guestSearch(ctx, id, headerToken(request, "Guest") ?? "", c.searchInput.pick({ query: true }).parse(query)),
  "POST /api/g/:id/items": async ({ ctx, request, id }) => guestAdd(ctx, id, headerToken(request, "Guest") ?? "", await readJson(request, c.addInput)),
};

const number = z.coerce.number().optional();
const flag = z.enum(["true", "false"]).transform((v) => v === "true").optional();
/** Query strings are text, so numbers and flags are converted before the shared schema checks them. */
const searchFromQuery = z
  .looseObject({ max_price: number, min_rating: number, max_eta_minutes: number, min_spice: number, max_spice: number, limit: number, veg_only: flag, include_closed: flag })
  .pipe(c.searchInput);

/** These need a login or a bearer token. `user` is always the caller, so nobody can name another account. */
export const PRIVATE: Record<string, Private> = {
  "GET /api/profile": async ({ user }) => ({ profile: profileView(user) }),
  "PUT /api/profile": async ({ ctx, user, request }) => ({ profile: profileView(await updateProfile(ctx, user.id, await readJson(request, c.profileInput))) }),
  /** A bearer token for connecting any MCP assistant to your own account. Shown once. */
  "POST /api/tokens": async ({ ctx, user }) => {
    const { token, expiresAt } = await issueToken(ctx, user.id, "mcp", "personal");
    return { token, expires_at: expiresAt.toISOString() };
  },

  "GET /api/restaurants": async ({ ctx, user, query }) => searchRestaurants(ctx, user.id, searchFromQuery.parse(query)),
  "GET /api/restaurants/:id/menu": async ({ ctx, user, id }) => getMenu(ctx, user.id, id),
  "GET /api/suggestions": async ({ ctx, user }) => suggestionsFor(ctx, user.id),

  "GET /api/cart": async ({ ctx, user }) => viewCart(ctx, user.id),
  "DELETE /api/cart": async ({ ctx, user }) => clearCart(ctx, user.id),
  "POST /api/cart/items": async ({ ctx, user, request }) => addToCart(ctx, user.id, await readJson(request, c.addInput)),
  "PATCH /api/cart/items/:id": async ({ ctx, user, request, id }) =>
    updateCartItem(ctx, user.id, { dish_id: id, ...(await readJson(request, c.updateInput.pick({ quantity: true }))) }),

  "GET /api/orders": async ({ ctx, user }) => ({ orders: await listOrders(ctx, user.id) }),
  "POST /api/orders": async ({ ctx, user, request }) => {
    const result = await placeOrder(ctx, user.id, (await readJson(request, c.placeInput)).confirmation_id);
    return Response.json(result, { status: result.status === "ORDER_PLACED" ? 201 : 202 });
  },
  "POST /api/orders/preview": async ({ ctx, user }) => previewOrder(ctx, user.id),
  "GET /api/orders/:id": async ({ ctx, user, id }) => trackOrder(ctx, user.id, id),
  "POST /api/orders/:id/cancel": async ({ ctx, user, id }) => cancelOrder(ctx, user.id, id),
  "GET /api/orders/:id/stream": orderStream,

  "GET /api/group": async ({ ctx, user }) => ({ group: await groupOf(ctx, user.id) }),
  "POST /api/group": async ({ ctx, user }) => ({ group: await startGroup(ctx, user.id) }),
  "DELETE /api/group": async ({ ctx, user }) => {
    await endGroup(ctx, user.id);
    return { group: null };
  },

  "GET /api/chat": async ({ ctx, user }) => chatView(ctx, user.id),
  "DELETE /api/chat": async ({ ctx, user }) => {
    await resetChat(ctx, user.id);
    return { ok: true };
  },
  /** One message in, a stream of Genie's text, votes, tool calls and results out. */
  "POST /api/chat": async ({ ctx, brain, user, request }) => {
    const { message } = await readJson(request, c.chatInput);
    const affordable = (await spentToday(ctx)) < (brain.dailyUsd ?? Infinity) ? brain : RULES_ONLY;
    return sseResponse<GenieEvent>(request.signal, async (send, signal) => {
      try {
        const { usage, usedUp } = await runTurn(ctx, user.id, message, send, { brain: affordable, signal });
        await addSpend(ctx, usedUp ? (brain.dailyUsd ?? 0) : usage.usd);
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        send({ type: "error", message: "Genie lost the thread for a moment. Nothing was ordered. Please try again." });
      }
    });
  },
};

const CLOSE_AFTER = 50_000;

/** Pushes the order each time its status changes. The browser reconnects by itself when this closes. */
async function orderStream({ ctx, user, request, id }: Call & { user: UserRow }): Promise<Response> {
  await trackOrder(ctx, user.id, id);
  return sseResponse<{ order: OrderView }>(request.signal, async (send, signal) => {
    const until = Date.now() + CLOSE_AFTER;
    let last = "";
    while (!signal.aborted && Date.now() < until) {
      const order = await trackOrder(ctx, user.id, id);
      const now = `${order.status}/${order.minutes_left}`;
      if (now !== last) send({ order });
      last = now;
      if (order.status === "DELIVERED" || order.status === "CANCELLED") return;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  });
}
