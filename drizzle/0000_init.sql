CREATE TABLE `auth_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `auth_tokens_user_idx` ON `auth_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `cart_items` (
	`user_id` text NOT NULL,
	`dish_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `dish_id`),
	FOREIGN KEY (`user_id`) REFERENCES `carts`(`user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dish_id`) REFERENCES `dishes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cart_items_quantity_range" CHECK("cart_items"."quantity" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE `carts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`restaurant_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `chats` (
	`user_id` text PRIMARY KEY NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`memory` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `confirmations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`stage` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`total` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `confirmations_user_idx` ON `confirmations` (`user_id`);--> statement-breakpoint
CREATE TABLE `dishes` (
	`id` text PRIMARY KEY NOT NULL,
	`restaurant_id` text NOT NULL,
	`name` text NOT NULL,
	`veg_type` text NOT NULL,
	`jain_friendly` integer NOT NULL,
	`spice_level` integer NOT NULL,
	`allergens` text NOT NULL,
	`peer_allergens` text NOT NULL,
	`price` integer NOT NULL,
	`prep_minutes` integer NOT NULL,
	`rating` real NOT NULL,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "dishes_price_positive" CHECK("dishes"."price" > 0)
);
--> statement-breakpoint
CREATE INDEX `dishes_restaurant_idx` ON `dishes` (`restaurant_id`);--> statement-breakpoint
CREATE TABLE `group_guests` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`name` text NOT NULL,
	`diet` text NOT NULL,
	`allergens` text NOT NULL,
	`added` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `group_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `group_guests_group_idx` ON `group_guests` (`group_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `group_guests_token_uq` ON `group_guests` (`token_hash`);--> statement-breakpoint
CREATE TABLE `group_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`host_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`host_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `group_orders_host_uq` ON `group_orders` (`host_id`);--> statement-breakpoint
CREATE TABLE `login_failures` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `login_failures_email_idx` ON `login_failures` (`email`,`created_at`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`restaurant_id` text NOT NULL,
	`confirmation_id` text NOT NULL,
	`items` text NOT NULL,
	`total` integer NOT NULL,
	`address_line` text NOT NULL,
	`city` text NOT NULL,
	`eta_minutes` integer NOT NULL,
	`safety_receipt` text NOT NULL,
	`placed_at` integer NOT NULL,
	`accepted_at` integer NOT NULL,
	`preparing_at` integer NOT NULL,
	`out_for_delivery_at` integer NOT NULL,
	`delivered_at` integer NOT NULL,
	`cancelled_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`restaurant_id`) REFERENCES `restaurants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`confirmation_id`) REFERENCES `confirmations`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "orders_total_positive" CHECK("orders"."total" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_confirmation_uq` ON `orders` (`confirmation_id`);--> statement-breakpoint
CREATE INDEX `orders_user_idx` ON `orders` (`user_id`,`placed_at`);--> statement-breakpoint
CREATE TABLE `restaurants` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`city` text NOT NULL,
	`cuisine` text NOT NULL,
	`raw_description` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`rating` real NOT NULL,
	`open_hours` text NOT NULL,
	`is_open` integer NOT NULL,
	`price_band` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `restaurants_city_idx` ON `restaurants` (`city`,`is_open`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`password_hash` text,
	`diet` text NOT NULL,
	`allergens` text DEFAULT '[]' NOT NULL,
	`budget` integer,
	`address_line` text NOT NULL,
	`city` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`is_eval` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `users_eval_created_idx` ON `users` (`is_eval`,`created_at`);