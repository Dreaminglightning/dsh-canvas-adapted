CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`template` text DEFAULT 'project' NOT NULL,
	`started_at` text,
	`ended_at` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_projects_updated` ON `projects` (`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_projects_archived` ON `projects` (`archived`);--> statement-breakpoint
ALTER TABLE `canvases` ADD `project_id` text;--> statement-breakpoint
ALTER TABLE `canvases` ADD `last_activity_at` text;--> statement-breakpoint
CREATE INDEX `idx_canvases_project` ON `canvases` (`project_id`);--> statement-breakpoint
CREATE INDEX `idx_canvases_activity` ON `canvases` (`last_activity_at`);--> statement-breakpoint
ALTER TABLE `edges` ADD `relation` text DEFAULT 'derived' NOT NULL;--> statement-breakpoint
ALTER TABLE `nodes` ADD `status` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `nodes` ADD `resolved_at` text;--> statement-breakpoint
ALTER TABLE `nodes` ADD `tags_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_nodes_status` ON `nodes` (`status`);--> statement-breakpoint
CREATE INDEX `idx_nodes_canvas_status` ON `nodes` (`canvas_id`,`status`);

--> statement-breakpoint
-- ── 数据迁移：v1 五类节点映射到 v2 五类（零丢失）──
-- 材料：ppt / reference 都归到 source
UPDATE `nodes` SET `kind` = 'source' WHERE `kind` IN ('ppt', 'reference');--> statement-breakpoint
-- 卡点：confusion 归到 question（老数据都是没解决的，status 默认 open 正好）
UPDATE `nodes` SET `kind` = 'question' WHERE `kind` = 'confusion';--> statement-breakpoint
-- 自建产出：custom 归到 output
UPDATE `nodes` SET `kind` = 'output' WHERE `kind` = 'custom';--> statement-breakpoint
-- 老画布没有活跃时间，用 updated_at 兜底，否则「最近动过什么」全空
UPDATE `canvases` SET `last_activity_at` = `updated_at` WHERE `last_activity_at` IS NULL;
