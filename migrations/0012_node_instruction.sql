-- 0012_node_instruction.sql
--
-- 节点级回答规范：节点可以选一个 NODE.md（如 TUTOR.md），
-- 之后这个节点上的对话按该规范回答；子节点选择别的规范即可覆盖上游。
--
-- 只加列，不重建表（重建 nodes 会级联清空 attachments，见 0008 的说明）。
-- null 表示“沿用主根祖先链上最近的一个规范”。

ALTER TABLE `nodes` ADD `instruction_path` text;
