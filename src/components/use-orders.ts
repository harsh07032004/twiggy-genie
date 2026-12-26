import { useCallback, useEffect, useRef, useState } from "react";
import type { Order } from "./api";

const NEWS: Record<string, (o: Order) => string> = {
  ACCEPTED: (o) => `${o.restaurant.name} accepted your order.`,
  PREPARING: (o) => `${o.restaurant.name} is cooking your food.`,
  OUT_FOR_DELIVERY: (o) => `Your order from ${o.restaurant.name} is on the way. About ${o.minutes_left} minutes to go.`,
  DELIVERED: (o) => `Your order from ${o.restaurant.name} is here. Enjoy your food!`,
};
export const isRunning = (o: Order) => o.status !== "DELIVERED" && o.status !== "CANCELLED";

/** The user's orders, newest first. Each one on its way is followed live: the server pushes every change. */
export function useOrders(initial: readonly Order[], onNews: (words: string) => void) {
  const [orders, setOrders] = useState<Order[]>(() => [...initial]);
  const sources = useRef(new Map<string, EventSource>());
  const seen = useRef(new Map(initial.map((o) => [o.order_id, o.status])));
  const news = useRef(onNews);
  news.current = onNews;

  const put = useCallback((order: Order) => {
    if (!seen.current.has(order.order_id)) seen.current.set(order.order_id, order.status);
    setOrders((all) => (all.some((o) => o.order_id === order.order_id) ? all.map((o) => (o.order_id === order.order_id ? order : o)) : [order, ...all]));
  }, []);

  const running = orders.filter(isRunning).map((o) => o.order_id).sort().join();
  useEffect(() => {
    const wanted = new Set(running.split(",").filter(Boolean));
    for (const [id, source] of sources.current) {
      if (wanted.has(id)) continue;
      source.close();
      sources.current.delete(id);
    }
    for (const id of wanted) {
      if (sources.current.has(id)) continue;
      const source = new EventSource(`/api/orders/${id}/stream`);
      sources.current.set(id, source);
      source.onmessage = (e) => {
        const { order } = JSON.parse(e.data) as { order: Order };
        const words = seen.current.get(id) === order.status ? undefined : NEWS[order.status]?.(order);
        seen.current.set(id, order.status);
        put(order);
        if (words) news.current(words);
      };
    }
  }, [running, put]);
  useEffect(() => () => {
    for (const source of sources.current.values()) source.close();
    sources.current.clear();
  }, []);
  return { orders, put };
}
