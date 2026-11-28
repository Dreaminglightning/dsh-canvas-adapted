-- 对话树改造（见 CANVAS-DIALOGUE-TREE-DESIGN.md）
--
-- 只做 ADD COLUMN + 建索引，**绝不重建表**：
-- 仓库里有过 `DROP TABLE nodes` 级联删光 attachments 的事故（schema.ts 注释），
-- SQLite 在事务里 PRAGMA foreign_keys=OFF 无效，重建表会级联删数据。
--
-- 顺序很重要：先加列 → 再由 backfill 脚本回填 role/parent_node_id →
-- 最后才建"主根入边唯一"的部分索引（否则老库里多入边的数据会让建索引失败）。
-- 因此那个唯一索引放在 0009，不在这里。

ALTER TABLE `edges` ADD `role` text DEFAULT 'branch' NOT NULL;
--> statement-breakpoint
ALTER TABLE `edges` ADD `order_index` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

ALTER TABLE `nodes` ADD `parent_node_id` text;
--> statement-breakpoint
ALTER TABLE `nodes` ADD `session_id` text;
--> statement-breakpoint
ALTER TABLE `nodes` ADD `context_stale` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `nodes` ADD `ctx_inject_start_seq` integer;
--> statement-breakpoint
ALTER TABLE `nodes` ADD `ctx_inject_end_seq` integer;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_edges_role` ON `edges` (`canvas_id`,`role`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_nodes_parent_node` ON `nodes` (`parent_node_id`);
