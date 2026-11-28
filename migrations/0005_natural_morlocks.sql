CREATE TABLE `zones` (
	`id` text PRIMARY KEY NOT NULL,
	`canvas_id` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`tone` text DEFAULT 'neutral' NOT NULL,
	`pos_x` integer DEFAULT 0 NOT NULL,
	`pos_y` integer DEFAULT 0 NOT NULL,
	`width` integer DEFAULT 460 NOT NULL,
	`height` integer DEFAULT 340 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`canvas_id`) REFERENCES `canvases`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_zones_canvas` ON `zones` (`canvas_id`);--> statement-breakpoint
ALTER TABLE `nodes` ADD `style` text DEFAULT 'plain' NOT NULL;