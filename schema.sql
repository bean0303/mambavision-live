CREATE TABLE `mv_access` (
	`id` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_note_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`note_key` text NOT NULL,
	`base` text NOT NULL,
	`text` text NOT NULL,
	`revision` text NOT NULL,
	`saved_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mv_history_by_key` ON `mv_note_history` (`note_key`,`id`);--> statement-breakpoint
CREATE TABLE `mv_notes` (
	`note_key` text PRIMARY KEY NOT NULL,
	`base` text NOT NULL,
	`text` text NOT NULL,
	`revision` text NOT NULL,
	`saved_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mv_screens` (
	`room` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`seq` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mv_screens_updated` ON `mv_screens` (`updated_at`);--> statement-breakpoint
CREATE TABLE `mv_throttle` (
	`bucket` text PRIMARY KEY NOT NULL,
	`tries` integer NOT NULL,
	`until` integer NOT NULL
);
