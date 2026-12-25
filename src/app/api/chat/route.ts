import { chatInput } from "@/contracts";
import { chatView, resetChat, runTurn } from "@/agent/genie";
import type { GenieEvent } from "@/agent/types";
import { readJson, userRoute } from "@/lib/http";
import { sseResponse } from "@/lib/sse";

export const maxDuration = 60;

export const GET = userRoute(async (ctx, user) => chatView(ctx, user.id));

export const DELETE = userRoute(async (ctx, user) => {
  await resetChat(ctx, user.id);
  return { ok: true };
});

/** One message in, a stream of Genie's text, tool calls and results out. */
export const POST = userRoute(async (ctx, user, request) => {
  const { message } = await readJson(request, chatInput);
  return sseResponse<GenieEvent>(request.signal, async (send, signal) => {
    try {
      await runTurn(ctx, user.id, message, send, { signal });
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      send({ type: "error", message: "Genie lost the thread for a moment. Nothing was ordered. Please try again." });
    }
  });
});
