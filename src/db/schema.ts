import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { ChatMessage } from "../agent/types";
import type { Allergen, Diet, VegType } from "../domain/diet";

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    /** scrypt hash. Null for users minted by /api/eval/token: they can never log in with a password. */
    passwordHash: text("password_hash"),
    diet: text("diet").$type<Diet>().notNull(),
    allergens: jsonb("allergens").$type<Allergen[]>().notNull().default([]),
    /** Default budget per order in rupees. Null means "no budget set". */
    budget: integer("budget"),
    addressLine: text("address_line").notNull(),
    city: text("city").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    isEval: boolean("is_eval").notNull().default(false),
    createdAt,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), index("users_eval_created_idx").on(t.isEval, t.createdAt)],
);

/** Browser sessions and MCP bearer tokens. Only a SHA-256 of the token is stored. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"session" | "mcp">().notNull(),
    label: text("label").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt,
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId)],
);

/** Failed logins, used to slow down password guessing. */
export const loginFailures = pgTable(
  "login_failures",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    createdAt,
  },
  (t) => [index("login_failures_email_idx").on(t.email, t.createdAt)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    /** UNTRUSTED vendor text. Never send this to a model: see domain/untrusted.ts. */
    rawDescription: text("raw_description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (t) => [index("restaurants_city_idx").on(t.city, t.isOpen)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: text("veg_type").$type<VegType>().notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: jsonb("allergens").$type<Allergen[]>().notNull(),
    /** What most other restaurants list for the same dish. Used by the peers safety checker. */
    peerAllergens: jsonb("peer_allergens").$type<Allergen[]>().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_idx").on(t.restaurantId), check("dishes_price_positive", sql`${t.price} > 0`)],
);

/** One active cart per user, tied to one restaurant at a time. */
export const carts = pgTable("carts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    userId: text("user_id")
      .notNull()
      .references(() => carts.userId, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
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
export const confirmations = pgTable(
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
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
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

export const orders = pgTable(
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
    items: jsonb("items").$type<OrderLine[]>().notNull(),
    total: integer("total").notNull(),
    addressLine: text("address_line").notNull(),
    city: text("city").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    safetyReceipt: jsonb("safety_receipt").$type<SafetyReceipt>().notNull(),
    /** Planned lifecycle times. Current status = a pure function of these and the clock. */
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull(),
    preparingAt: timestamp("preparing_at", { withTimezone: true }).notNull(),
    outForDeliveryAt: timestamp("out_for_delivery_at", { withTimezone: true }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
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
export const chats = pgTable("chats", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<ChatMessage[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Group order: friends open a link and add dishes to the host's cart. */
export const groupOrders = pgTable(
  "group_orders",
  {
    id: text("id").primaryKey(),
    hostId: text("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt,
  },
  (t) => [uniqueIndex("group_orders_host_uq").on(t.hostId)],
);

export const groupGuests = pgTable(
  "group_guests",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groupOrders.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    name: text("name").notNull(),
    diet: text("diet").$type<Diet>().notNull(),
    allergens: jsonb("allergens").$type<Allergen[]>().notNull(),
    /** What this guest added, for the "Riya added 2 × Masala Dosa" list. */
    added: jsonb("added").$type<{ dish_id: string; name: string; quantity: number }[]>().notNull().default([]),
    createdAt,
  },
  (t) => [index("group_guests_group_idx").on(t.groupId), uniqueIndex("group_guests_token_uq").on(t.tokenHash)],
);
