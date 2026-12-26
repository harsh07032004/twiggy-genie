import { count } from "drizzle-orm";
import { z } from "zod";
import dishesJson from "../../data/dishes.json";
import restaurantsJson from "../../data/restaurants.json";
import { ALLERGENS, VEG_TYPES } from "../domain/diet";
import { peerAllergensOf } from "../domain/safety";
import { assertSafeName } from "../domain/untrusted";
import type { Store } from "./client";
import { dishes, restaurants } from "./schema";

const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().transform(assertSafeName),
  city: z.string(),
  cuisine: z.string().transform(assertSafeName),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().transform(assertSafeName),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

/** A Durable Object accepts at most 100 values per statement, and a row has 11 of them. */
const ROWS_PER_INSERT = 9;
const inBatches = <T>(rows: T[]): T[][] => Array.from({ length: Math.ceil(rows.length / ROWS_PER_INSERT) }, (_, i) => rows.slice(i * ROWS_PER_INSERT, (i + 1) * ROWS_PER_INSERT));

/** Loads the dataset once. Bad rows fail loudly here instead of reaching a customer. */
export async function seedCatalogue({ db, transaction }: Store): Promise<{ seeded: boolean }> {
  const [existing] = await db.select({ n: count() }).from(dishes);
  if (existing && existing.n > 0) return { seeded: false };

  const restaurantRows = z.array(restaurantSchema).parse(restaurantsJson);
  const dishRows = z.array(dishSchema).parse(dishesJson);

  const peers = peerAllergensOf(dishRows.map((d) => ({ id: d.id, restaurantId: d.restaurant_id, name: d.name, allergens: d.allergens })));

  await transaction(async () => {
    for (const rows of inBatches(restaurantRows)) await db
      .insert(restaurants)
      .values(
        rows.map((r) => ({
          id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rawDescription: r.description,
          lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
        })),
      )
      .onConflictDoNothing();
    for (const rows of inBatches(dishRows)) {
      await db
        .insert(dishes)
        .values(
          rows.map((d) => ({
            id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level, allergens: d.allergens, peerAllergens: peers.get(d.id)!, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
          })),
        )
        .onConflictDoNothing();
    }
  });
  return { seeded: true };
}
