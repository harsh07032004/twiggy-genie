import type { Place } from "./table";

const LONG = /dosa/i;
const RING = 1.03;

function onRing(id: string, dish: string, turn: number): Place {
  const long = LONG.test(dish);
  const radius = long ? 1.1 : RING;
  return { id, dish, x: Math.sin(turn) * radius, z: Math.cos(turn) * radius, scale: long ? 0.92 : 1, turn: long ? turn : 0 };
}

/** The full plate of the first page: one dish in the middle and seven around it. */
export function fullPlate(dishes: readonly (string | null)[]): Place[] {
  return dishes.flatMap((dish, i): Place[] => {
    if (!dish) return [];
    if (i === 0) return [{ id: "0", dish, x: 0, z: 0, scale: 1.3 }];
    return [onRing(String(i), dish, ((i - 1) / (dishes.length - 1)) * Math.PI * 2)];
  });
}

/** The visitor's own ticket. One dish gets the middle; more spread out around the plate. */
export function ticketPlate(items: readonly { dish_id: string; name: string; quantity: number }[]): Place[] {
  const each = items.flatMap((i) => Array.from({ length: Math.min(i.quantity, 4) }, (_, n) => ({ id: `${i.dish_id}-${n}`, dish: i.name })));
  // Everyone gets a place before second helpings do.
  const inOrder = [...each].sort((a, b) => Number(a.id.split("-")[1]) - Number(b.id.split("-")[1])).slice(0, 8);
  if (inOrder.length === 1) return [{ ...inOrder[0]!, x: 0, z: 0, scale: LONG.test(inOrder[0]!.dish) ? 1.5 : 1.9 }];
  if (inOrder.length === 2) return inOrder.map((d, i) => ({ ...d, x: LONG.test(d.dish) ? 0 : i ? 0.66 : -0.66, z: LONG.test(d.dish) ? (i ? 0.6 : -0.6) : 0, scale: 1.4 }));
  if (inOrder.length <= 4) return inOrder.map((d, i) => ({ ...onRing(d.id, d.dish, ((i + 0.5) / inOrder.length) * Math.PI * 2), x: Math.sin(((i + 0.5) / inOrder.length) * Math.PI * 2) * 0.8, z: Math.cos(((i + 0.5) / inOrder.length) * Math.PI * 2) * 0.8, scale: LONG.test(d.dish) ? 0.95 : 1.2 }));
  const middle = inOrder.findIndex((d) => /rice|biryani/i.test(d.dish));
  const [centre] = inOrder.splice(Math.max(0, middle), 1);
  return [{ ...centre!, x: 0, z: 0, scale: LONG.test(centre!.dish) ? 0.92 : 1.3 }, ...inOrder.map((d, i) => onRing(d.id, d.dish, (i / inOrder.length) * Math.PI * 2))];
}
