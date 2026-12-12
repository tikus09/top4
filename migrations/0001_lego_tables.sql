CREATE TABLE `sets` (
	`set_num` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`year` integer NOT NULL,
	`theme_id` integer NOT NULL,
	`num_parts` integer NOT NULL,
	`img_url` text,
	`removed_at` integer,
	FOREIGN KEY (`theme_id`) REFERENCES `themes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sets_theme_year_idx` ON `sets` (`theme_id`,`year`);--> statement-breakpoint
CREATE INDEX `sets_year_idx` ON `sets` (`year`);--> statement-breakpoint
CREATE TABLE `themes` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`parent_id` integer,
	FOREIGN KEY (`parent_id`) REFERENCES `themes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `top4_picks` (
	`user_id` text NOT NULL,
	`position` integer NOT NULL,
	`set_num` text NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `position`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`set_num`) REFERENCES `sets`(`set_num`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "top4_picks_position_check" CHECK("top4_picks"."position" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE INDEX `top4_picks_set_num_idx` ON `top4_picks` (`set_num`);--> statement-breakpoint
CREATE UNIQUE INDEX `top4_picks_user_set_unique` ON `top4_picks` (`user_id`,`set_num`);