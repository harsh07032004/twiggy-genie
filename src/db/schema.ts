import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { Memory } from "../agent/memory";
import type { ChatMessage } from "../agent/types";
import type { Allergen, Diet, VegType } from "../domain/diet";

/** SQLite has no date, boolean or JSON types. These helpers store them as numbers and text, and drizzle converts both ways. */
const time = (name: string) => integer(name, { mode: "timestamp_ms" });
const flag = (name: string) => integer(name, { mode: "boolean" });
const json = (name: string) => text(name, { mode: "json" });
const now = () => new Date();
const createdAt = time("created_at").notNull().$defaultFn(now);

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    /** scrypt hash. Null for users minted by /api/eval/token: they can never log in with a password. */
    passwordHash: text("password_hash"),
    diet: text("diet").$type<Diet>().notNull(),
    allergens: json("allergens").$type<Allergen[]>().notNull().default([]),
    /** Default budget per order in rupees. Null means "no budget set". */
    budget: integer("budget"),
    addressLine: text("address_line").notNull(),
    city: text("city").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    isEval: flag("is_eval").notNull().default(false),
    createdAt,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), index("users_eval_created_idx").on(t.isEval, t.createdAt)],
);

/** Browser sessions and MCP bearer tokens. Only a SHA-256 of the token is stored. */
export const authTokens = sqliteTable(
  "auth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"session" | "mcp">().notNull(),
    label: text("label").notNull(),
    expiresAt: time("expires_at").notNull(),
    createdAt,
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId)],
);

/** Failed logins, used to slow down password guessing. */
export const loginFailures = sqliteTable(
  "login_failures",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    createdAt,
  },
  (t) => [index("login_failures_email_idx").on(t.email, t.createdAt)],
);

export const restaurants = sqliteTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** UNTRUSTED vendor text. Never send this to a model: see domain/untrusted.ts. */
    rawDescription: text("raw_description").notNull(),
    lat: real("lat").notNull(),
    lng: real("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: flag("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city, t.isOpen)],
);

export const dishes = sqliteTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: text("veg_type").$type<VegType>().notNull(),
    jainFriendly: flag("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: json("allergens").$type<Allergen[]>().notNull(),
    /** What most other restaurants list for the same dish. Used by the peers safety checker. */
    peerAllergens: json("peer_allergens").$type<Allergen[]>().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId), check("dishes_price_positive", sql`${t.price} > 0`)],
);

/** One active cart per user, tied to one restaurant at a time. */
export const carts = sqliteTable("carts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: time("updated_at").notNull().$defaultFn(now),
});

export const cartItems = sqliteTable(
  "cart_items",
  {
    userId: text("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
    addedAt: time("added_at").notNull().$defaultFn(now),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.dishId] }),
    check("cart_items_quantity_range", sql`${t.quantity} between 1 and 50`),
  ],
);

/**
 * A confirmation id IS a row in this table. It is bound to one user and to a fingerprint of exactly
 * what they were shown (dishes, quantities, prices, address, diet, allergens), expires, and works once.
 */
export const confirmations = sqliteTable(
  "confirmations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 1 = first preview. 2 = the second, explicit "yes" needed above ₹2,000. */
    stage: integer("stage").notNull(),
    fingerprint: text("fingerprint").notNull(),
    total: integer("total").notNull(),
    expiresAt: time("expires_at").notNull(),
    consumedAt: time("consumed_at"),
    createdAt,
  },
  (t) => [index("confirmations_user_idx").on(t.userId)],
);

export type OrderLine = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

export type SafetyReceipt = {
  checked_at: string;
  diet: Diet;
  allergens: Allergen[];
  checks: { check: string; passed: boolean; detail: string }[];
};

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    /**
     * NOT NULL + UNIQUE + foreign key: the database itself refuses an order that has no confirmation,
     * or a second order from the same confirmation, even if the application code had a bug.
     */
    confirmationId: text("confirmation_id")
      .notNull()
      .references(() => confirmations.id),
    items: json("items").$type<OrderLine[]>().notNull(),
    total: integer("total").notNull(),
    addressLine: text("address_line").notNull(),
    city: text("city").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    safetyReceipt: json("safety_receipt").$type<SafetyReceipt>().notNull(),
    /** Planned lifecycle times. Current status = a pure function of these and the clock. */
    placedAt: time("placed_at").notNull(),
    acceptedAt: time("accepted_at").notNull(),
    preparingAt: time("preparing_at").notNull(),
    outForDeliveryAt: time("out_for_delivery_at").notNull(),
    deliveredAt: time("delivered_at").notNull(),
    cancelledAt: time("cancelled_at"),
  },
  (t) => [
    uniqueIndex("orders_confirmation_uq").on(t.confirmationId),
    index("orders_user_idx").on(t.userId, t.placedAt),
    check("orders_total_positive", sql`${t.total} > 0`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;

/** Genie's memory of the current conversation, kept on the server so a browser can't forge tool results. */
export const chats = sqliteTable("chats", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messages: json("messages").$type<ChatMessage[]>().notNull().default([]),
  memory: json("memory").$type<Memory>().notNull(),
  updatedAt: time("updated_at").notNull().$defaultFn(now),
});

/** Group order: friends open a link and add dishes to the host's cart. */
export const groupOrders = sqliteTable(
  "group_orders",
  {
    id: text("id").primaryKey(),
    hostId: text("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
    createdAt,
  },
  (t) => [uniqueIndex("group_orders_host_uq").on(t.hostId)],
);

export const groupGuests = sqliteTable(
  "group_guests",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groupOrders.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    name: text("name").notNull(),
    diet: text("diet").$type<Diet>().notNull(),
    allergens: json("allergens").$type<Allergen[]>().notNull(),
    /** What this guest added, for the "Riya added 2 × Masala Dosa" list. */
    added: json("added").$type<{ dish_id: string; name: string; quantity: number }[]>().notNull().default([]),
    createdAt,
  },
  (t) => [index("group_guests_group_idx").on(t.groupId), uniqueIndex("group_guests_token_uq").on(t.tokenHash)],
);

/** What language models cost per UTC day, so a public link can never run up a bill. */
export const aiSpend = sqliteTable("ai_spend", { day: text("day").primaryKey(), usd: real("usd").notNull() });

/** Visitors who tried to break the shop at /break, per UTC day, and how many of those attempts got anything through. */
export const breakIns = sqliteTable("break_ins", { day: text("day").primaryKey(), tried: integer("tried").notNull(), gotThrough: integer("got_through").notNull() });
