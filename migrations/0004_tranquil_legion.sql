CREATE INDEX `idx_nodes_kind` ON `nodes` (`kind`);--> statement-breakpoint
-- Data migration: merge note/question/task into a single `text` kind.
-- Order matters: set note.status='none' FIRST, then rename kinds.
-- Otherwise the old question/task rows (status open/doing) would be wiped too.
UPDATE `nodes` SET `status` = 'none' WHERE `kind` = 'note';--> statement-breakpoint
UPDATE `nodes` SET `kind` = 'text' WHERE `kind` IN ('note', 'question', 'task');--> statement-breakpoint
-- Edges now carry meaning: "this text explains that node".
-- The old placeholder relations become `explains`.
UPDATE `edges` SET `relation` = 'explains';--> statement-breakpoint
-- Only `text` nodes can be "tracked" (open/doing/done). Materials and outputs
-- always sit at `none`, otherwise every uploaded file would show up as "still open".
UPDATE `nodes` SET `status` = 'none' WHERE `kind` IN ('source', 'output');
