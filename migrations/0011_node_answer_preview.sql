-- 0011_node_answer_preview.sql
--
-- 卡片要显示"这轮问答"：标题 + `DSH 会话 · 第 N 轮` + 回答正文。
-- 回答本身在 DSH 会话日志里，画布这里只存一份**预览**（和 dsh-synapse 一样）：
--   - 会话日志是唯一事实来源，画布不能变成第二份副本；
--   - 每 2 秒轮询一次画布，如果每次都去读所有节点的会话日志，会把 CPU 吃满。
--
-- 写入方只有一个：DSH 画布插件的本地桥（bridge.ts），在
-- `session/event` 的 assistant/message 落地时写回。所以这三个字段是**缓存**，
-- 丢了也不影响正确性（下次回答会重新写）。
--
-- 注意：本文件有多条语句，必须用语句分隔符；且每段都要**以语句结尾**，
-- 不能让某一段只剩注释（否则 drizzle 报 "contains no statements"）。

ALTER TABLE nodes ADD COLUMN last_answer_md TEXT;
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN last_answer_at TEXT;
--> statement-breakpoint
ALTER TABLE nodes ADD COLUMN turn_count INTEGER NOT NULL DEFAULT 0;
