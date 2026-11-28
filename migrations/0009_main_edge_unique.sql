-- 主根入边唯一：一个 target 至多一条 role='main' 的入边。
--
-- 必须在 backfill（scripts/backfill-dialogue-tree.ts）之后才能建：
-- 老库里存在"同一 target 有 2 条入边"的数据，直接建索引会失败。
--
-- SQLite 的部分唯一索引正好表达"只对 main 生效"：
--   CREATE UNIQUE INDEX ... ON edges(target_id) WHERE role = 'main'
--
-- 用 IF NOT EXISTS 让这一步可重入（迁移重跑不会报错）。

CREATE UNIQUE INDEX IF NOT EXISTS `uq_edges_main_target`
  ON `edges` (`target_id`) WHERE `role` = 'main';
