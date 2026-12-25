import { userRoute } from "@/lib/http";
import { sseResponse } from "@/lib/sse";
import { type OrderView, trackOrder } from "@/services/orders";

export const maxDuration = 60;
const CLOSE_AFTER = 50_000;

/** Pushes the order each time its status changes. The browser reconnects by itself when this closes. */
export const GET = userRoute(async (ctx, user, request, { id }) => {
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
});
