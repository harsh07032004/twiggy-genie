import { connectPglite, type Db } from "@/db/client";
import { users } from "@/db/schema";
import type { Allergen, Diet } from "@/domain/diet";
import { CITIES, type City } from "@/domain/geo";
import type { Ctx } from "@/services/context";

export class Clock {
  constructor(public time = new Date("2026-12-25T07:30:00Z").getTime()) {}
  now = () => new Date(this.time);
  advance(ms: number) {
    this.time += ms;
  }
}

export async function testShop(): Promise<{ ctx: Ctx; db: Db; clock: Clock; close: () => Promise<void>; user: (p?: Profile) => Promise<string> }> {
  const { db, close } = await connectPglite();
  const clock = new Clock();
  let n = 0;
  return {
    ctx: { db, now: clock.now },
    db,
    clock,
    close,
    async user(p = {}) {
      const id = `u${++n}`;
      const city = p.city ?? "Bengaluru";
      await db.insert(users).values({
        id, email: `${id}@test.local`, name: id, diet: p.diet ?? "nonveg", allergens: p.allergens ?? [], budget: p.budget ?? null,
        addressLine: "12 Test Street", city, ...CITIES[city],
      });
      return id;
    },
  };
}
type Profile = { diet?: Diet; allergens?: Allergen[]; city?: City; budget?: number | null };
