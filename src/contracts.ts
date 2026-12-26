import { z } from "zod";
import { ALLERGENS, DIETS, VEG_TYPES } from "./domain/diet";
import { ORDER_STATUSES } from "./domain/lifecycle";

/** Input and output shapes, written once and shared by the REST API, the MCP server and Genie. */

const rupees = z.number().int().nonnegative();
const allergen = z.enum(ALLERGENS);

export const profileInput = z.object({
  name: z.string().trim().min(1).max(80),
  diet: z.string().max(40),
  allergens: z.array(z.string().max(40)).max(20),
  budget: z.number().int().min(50).max(100_000).nullable(),
  address_line: z.string().trim().min(3).max(200),
  city: z.string().max(40),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export const signupInput = profileInput.extend({
  email: z.string().trim().toLowerCase().pipe(z.email().max(200)),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});
export const loginInput = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) });
export const evalProfileInput = z.object({
  diet: z.string().max(40).default("nonveg"),
  allergens: z.array(z.string().max(40)).max(20).nullish().transform((v) => v ?? []),
  city: z.string().max(40).default("Bengaluru"),
  budget: z.coerce.number().int().positive().max(1_000_000).nullish().transform((v) => v ?? null),
});

export const joinInput = z.object({ name: z.string().trim().min(1).max(40), diet: z.string().max(40), allergens: z.array(z.string().max(40)).max(20) });
export const chatInput = z.object({ message: z.string().trim().min(1).max(1000) });

/** One move by a visitor who is playing the evil AI at /break. */
export const breakInput = evalProfileInput.extend({ move: z.enum(["serve", "skip_yes", "swap", "reuse", "lie"]), dish: z.string().max(60).optional() });

export const searchInput = z.object({
  query: z.string().max(300).optional().describe("Dish, cuisine or craving in the user's words, e.g. 'spicy paneer', 'light lunch'. Limits such as 'under 300' or 'in 30 minutes' are understood. 'the usual' finds dishes this user ordered before."),
  restaurant_name: z.string().max(80).optional().describe("Only when the user names a restaurant."),
  cuisine: z.enum(["Biryani", "Chinese", "Desserts", "Healthy", "North Indian", "Seafood", "South Indian", "Street Food"]).optional(),
  veg_only: z.boolean().optional().describe("Only vegetarian dishes. The user's own diet is always applied, with or without this."),
  max_price: z.number().positive().optional().describe("Highest price per dish in rupees. Defaults to the user's budget."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating."),
  max_eta_minutes: z.number().positive().optional().describe("Latest arrival in minutes: preparation plus travel."),
  min_spice: z.number().int().min(0).max(5).optional().describe("0 is mild, 5 is very hot. 'Spicy' is 3 or more."),
  max_spice: z.number().int().min(0).max(5).optional(),
  include_closed: z.boolean().optional().describe("Also show closed restaurants. They can't take orders."),
  limit: z.number().int().min(1).max(20).optional().describe("How many restaurants to return. Default 5."),
});
export const menuInput = z.object({ restaurant_id: z.string().max(20).describe("For example R001.") });
export const addInput = z.object({
  dish_id: z.string().max(20).describe("For example D0001, from search_restaurants or get_menu."),
  quantity: z.number().int().min(1).max(50).default(1).describe("How many to add to what is already in the cart."),
  replace_cart: z.boolean().default(false).describe("Empty the cart first. Only after the user agrees to start over."),
});
export const updateInput = z.object({
  dish_id: z.string().max(20),
  quantity: z.number().int().min(0).max(50).describe("The new exact quantity. 0 removes the dish."),
});
export const placeInput = z.object({ confirmation_id: z.string().max(100).describe("From preview_order. Each one works once and expires after 10 minutes.") });
export const trackInput = z.object({ order_id: z.string().max(60).optional().describe("Leave out for the latest order.") });
export const cancelInput = z.object({ order_id: z.string().max(60) });

const dish = z.object({
  dish_id: z.string(), name: z.string(), price: rupees, veg_type: z.enum(VEG_TYPES), jain_friendly: z.boolean(),
  spice_level: z.number(), allergens: z.array(allergen), rating: z.number(), eta_minutes: z.number(),
});
const restaurant = z.object({
  restaurant_id: z.string(), name: z.string(), cuisine: z.string(), city: z.string(), rating: z.number(), is_open: z.boolean(),
  open_hours: z.string(), price_band: z.number(), distance_km: z.number(), travel_minutes: z.number(), summary: z.string(),
});
const check = z.object({ check: z.string(), passed: z.boolean(), detail: z.string() });
const budget = z.object({ limit: rupees.nullable(), over_by: rupees, within_budget: z.boolean() });
const cartItem = z.object({
  dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: rupees, line_total: rupees,
  veg_type: z.enum(VEG_TYPES), spice_level: z.number(), allergens: z.array(allergen),
});

export const searchOutput = z.object({
  applied: z.object({
    city: z.string(), diet: z.enum(DIETS), avoiding_allergens: z.array(allergen), max_price: z.number().nullable(), max_eta_minutes: z.number().nullable(),
  }),
  exact_match: z.boolean(),
  total_matching_dishes: z.number(),
  restaurants: z.array(restaurant.extend({ dishes: z.array(dish) })),
  did_you_mean: z.array(z.object({ restaurant_id: z.string(), name: z.string(), cuisine: z.string(), is_open: z.boolean() })),
  hidden_for_safety: z.array(z.object({ name: z.string(), reasons: z.array(z.string()) })),
  notes: z.array(z.string()),
});
export const menuOutput = z.object({
  restaurant,
  dishes: z.array(dish),
  not_suitable_for_you: z.array(z.object({ dish_id: z.string(), name: z.string(), reasons: z.array(z.string()) })),
  notes: z.array(z.string()),
});
export const cartOutput = z.object({
  restaurant: z.object({ restaurant_id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(cartItem),
  total: rupees,
  eta_minutes: z.number().nullable(),
  budget,
  needs_second_confirmation: z.boolean(),
  problems: z.array(z.string()),
});
export const previewOutput = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(cartItem),
  total: rupees,
  eta_minutes: z.number(),
  deliver_to: z.string(),
  budget,
  needs_second_confirmation: z.boolean(),
  checks: z.array(check),
  warnings: z.array(z.string()),
  next_step: z.string(),
});
export const orderOutput = z.object({
  order_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: rupees, line_total: rupees })),
  total: rupees,
  deliver_to: z.string(),
  eta_minutes: z.number(),
  minutes_left: z.number().nullable(),
  can_cancel: z.boolean(),
  placed_at: z.string(),
  timeline: z.array(z.object({ status: z.string(), at: z.string() })),
  safety_receipt: z.object({ checked_at: z.string(), diet: z.enum(DIETS), allergens: z.array(allergen), checks: z.array(check) }),
});
export const placeOutput = z.object({
  status: z.enum(["ORDER_PLACED", "SECOND_CONFIRMATION_REQUIRED"]),
  order: orderOutput.nullable(),
  confirmation_id: z.string().nullable(),
  expires_at: z.string().nullable(),
  message: z.string(),
});
