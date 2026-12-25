/**
 * ORDER SIMULATOR
 *
 * The schedule is fixed when the order is placed, and the status is a pure function of that schedule
 * and the clock. There is no background job, so it cannot drift, get stuck, or die on serverless hosting.
 */
export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type Schedule = {
  placedAt: Date;
  acceptedAt: Date;
  preparingAt: Date;
  outForDeliveryAt: Date;
  deliveredAt: Date;
};

/** Real seconds per simulated minute: 6 means a 30-minute delivery plays out in 3 minutes. */
export function simSecondsPerMinute(): number {
  const value = Number(process.env.SIM_SECONDS_PER_MINUTE ?? 6);
  return Number.isFinite(value) && value > 0 ? value : 6;
}

export function planSchedule(placedAt: Date, prepMinutes: number, travelMinutes: number, secondsPerMinute = simSecondsPerMinute()): Schedule {
  const at = (minutes: number) => new Date(placedAt.getTime() + minutes * secondsPerMinute * 1000);
  const ready = Math.max(prepMinutes, 3);
  return { placedAt, acceptedAt: at(1), preparingAt: at(2), outForDeliveryAt: at(ready), deliveredAt: at(ready + travelMinutes) };
}

export function statusAt(order: Schedule & { cancelledAt: Date | null }, now: Date): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  if (now >= order.deliveredAt) return "DELIVERED";
  if (now >= order.outForDeliveryAt) return "OUT_FOR_DELIVERY";
  if (now >= order.preparingAt) return "PREPARING";
  if (now >= order.acceptedAt) return "ACCEPTED";
  return "PLACED";
}

/** Once the food is on the road it can't be cancelled. */
export function isCancellable(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
