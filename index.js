import fs, { existsSync, readFileSync, statSync } from "node:fs";
import path, { extname, join, normalize, resolve } from "node:path";
import { spawn } from "node:child_process";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { and, asc, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import * as z from "zod/v4";
import { randomUUID } from "node:crypto";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import zlib from "node:zlib";
import { createServer } from "node:http";
import { Readable } from "node:stream";
//#region \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/schema.js
var schema_exports = /* @__PURE__ */ __exportAll({
	attachments: () => attachments,
	canvases: () => canvases,
	edges: () => edges,
	events: () => events,
	nodes: () => nodes,
	projects: () => projects,
	taskResults: () => taskResults,
	tasks: () => tasks,
	zones: () => zones
});
/**
* 表结构是唯一来源：drizzle-kit 从这里生成 migrations，
* 运行时也从这里拿类型。改表就改这个文件，然后 pnpm gen && pnpm migrate。
*
* 约定：
* - 主键统一是带前缀的字符串（cv_ / n_ / e_ / att_ / task_ / tr_ / ev_）
* - 时间统一 ISO 字符串，不用整数时间戳（SQLite 里可读，跨语言不踩时区）
* - 布尔用 integer({ mode: "boolean" })
*
* 索引说明：SQLite 不会自动给外键建索引（和 MySQL 不同），
* 所以按"实际会怎么查"显式声明。
*/
const projects = sqliteTable("projects", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	description: text("description"),
	/** 一个长期任务的种类，只用于给默认模板：course | project | office */
	template: text("template").notNull().default("project"),
	startedAt: text("started_at"),
	endedAt: text("ended_at"),
	archived: integer("archived", { mode: "boolean" }).notNull().default(false),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull()
}, (t) => [index("idx_projects_updated").on(t.updatedAt), index("idx_projects_archived").on(t.archived)]);
const canvases = sqliteTable("canvases", {
	id: text("id").primaryKey(),
	/**
	* 所属项目（可空）。一个长期任务下有多张画布，
	* 但不挂项目单独用一张画布也完全正常 —— 不破坏老用法。
	*/
	projectId: text("project_id"),
	name: text("name").notNull(),
	description: text("description"),
	/** 自由标签，JSON 数组字符串。程序不解释含义，怎么组织由用户决定 */
	tagsJson: text("tags_json").notNull().default("[]"),
	pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
	archived: integer("archived", { mode: "boolean" }).notNull().default(false),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
	lastOpenedAt: text("last_opened_at"),
	/** 最近一次**内容**变动，用来做「最近动过什么」。和 last_opened_at 不同 */
	lastActivityAt: text("last_activity_at")
}, (t) => [
	index("idx_canvases_updated").on(t.updatedAt),
	index("idx_canvases_project").on(t.projectId),
	index("idx_canvases_activity").on(t.lastActivityAt)
]);
const nodes = sqliteTable("nodes", {
	id: text("id").primaryKey(),
	canvasId: text("canvas_id").notNull().references(() => canvases.id, { onDelete: "cascade" }),
	/** source | text | output */
	kind: text("kind").notNull(),
	title: text("title").notNull().default(""),
	contentMd: text("content_md").notNull().default(""),
	/** 文件型节点的摘录：WorkBuddy 读不到文件时的兜底 */
	excerpt: text("excerpt").notNull().default(""),
	/** 仅思维导图用 */
	parentId: text("parent_id"),
	posX: integer("pos_x").notNull().default(0),
	posY: integer("pos_y").notNull().default(0),
	/** 用户拉伸出来的尺寸。null 表示用客户端的默认值 */
	width: integer("width"),
	height: integer("height"),
	/**
	* none | open | doing | done
	*
	* `none` 是默认：文字节点只是"解释/想法"，不是待办。
	* 只有用户主动标成 open/doing 的才会出现在「还开着」里 ——
	* 否则合并成一类之后，每条笔记都会被算成"还欠着"。
	*/
	status: text("status").notNull().default("open"),
	/** 问题的解决时间，用来回答"我用了多久搞懂" */
	resolvedAt: text("resolved_at"),
	/**
	* none | amber | violet | green | blue | rose
	*
	* 纯视觉的样式标签：给这张卡一个颜色，在一堆节点里一眼分出归属。
	* 和 status 分开是因为两者管的事不同 —— status 管推进，style 管颜色。
	*
	* ⚠️ 列默认值仍然是 'plain'（历史值），**不要改成 'none'**：
	*    改默认值会让 drizzle-kit 生成"重建 nodes 表"的迁移，
	*    而 SQLite 在事务里 `PRAGMA foreign_keys=OFF` 无效，
	*    于是 DROP TABLE nodes 会级联删光 attachments 记录
	*    （在库副本上实测过：节点 17 个不变，附件 6 → 0）。
	*    代码写入时总会显式带 style，这个默认值用不到；旧值由
	*    services/nodes.ts 在读取时归一化。
	*/
	style: text("style").notNull().default("plain"),
	/** 节点级自由标签，JSON 数组字符串 */
	tagsJson: text("tags_json").notNull().default("[]"),
	/** 乐观并发：每次写入 +1 */
	revision: integer("revision").notNull().default(1),
	/** human | mcp */
	createdBy: text("created_by").notNull().default("human"),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
	/**
	* 主根父节点。与 edges 里 role='main' 的入边一一对应，
	* 冗余一列是为了**取祖先链不用每次回溯查边**（对话上下文是热路径）。
	*
	* null = 根节点（没有主根父）。
	*/
	parentNodeId: text("parent_node_id"),
	/**
	* 该节点的对话绑定的 DSH 会话 id。null = 还没开过对话。
	*
	* 一个节点最多一个会话 —— 上下文由"主根祖先链 + 自身"决定，
	* 不需要在同一节点上并存多份上下文。
	*/
	sessionId: text("session_id"),
	/**
	* 上下文是否已过期：主根祖先链被改动、或祖先正文被编辑后置 true。
	*
	* 为什么不自动重建：会话是仅追加日志，历史一进日志就不可回收；
	* 隐式刷新会让同一会话里模型前后看到的上下文不一致。
	*/
	contextStale: integer("context_stale", { mode: "boolean" }).notNull().default(false),
	/**
	* 注入的"画布上下文"消息在 surface 上的 seq 区间（当前恒为单点，留区间便于将来 replace）。
	* 仅在需要 replace 旧注入时才用得上。
	*/
	ctxInjectStartSeq: integer("ctx_inject_start_seq"),
	ctxInjectEndSeq: integer("ctx_inject_end_seq"),
	/**
	* 卡片上显示的"这轮回答"预览（**缓存**，不是事实来源）。
	*
	* 正文在 DSH 会话日志里，这里只存截断的一份，供画布轮询时直接渲染 ——
	* 否则每 2 秒要读所有节点的会话日志。写入方：DSH 画布插件的本地桥，
	* 在 assistant/message 落地时回写。丢了不影响正确性（下次回答会重写）。
	*/
	lastAnswerMd: text("last_answer_md"),
	lastAnswerAt: text("last_answer_at"),
	/** 该会话已完成几轮（回答条数）。卡片上显示「第 N 轮」 */
	turnCount: integer("turn_count").notNull().default(0),
	/**
	* 节点级回答规范（NODE.md）文件名。
	*
	* 只存 `instructions/` 目录里的文件名（如 `TUTOR.md`），不存绝对路径 ——
	* 规范库可以整体搬家，数据库里不会留下机器相关的路径。
	*
	* null = 本节点没有自己的规范，沿用主根祖先链上最近的一个。
	*/
	instructionPath: text("instruction_path")
}, (t) => [
	index("idx_nodes_canvas").on(t.canvasId),
	index("idx_nodes_canvas_kind").on(t.canvasId, t.kind),
	index("idx_nodes_kind").on(t.kind),
	index("idx_nodes_parent").on(t.parentId),
	index("idx_nodes_status").on(t.status),
	index("idx_nodes_canvas_status").on(t.canvasId, t.status),
	index("idx_nodes_parent_node").on(t.parentNodeId)
]);
const edges = sqliteTable("edges", {
	id: text("id").primaryKey(),
	canvasId: text("canvas_id").notNull().references(() => canvases.id, { onDelete: "cascade" }),
	sourceId: text("source_id").notNull(),
	targetId: text("target_id").notNull(),
	label: text("label"),
	/** link | mindmap | derived —— 降级为纯视觉，不再参与上下文计算 */
	kind: text("kind").notNull().default("link"),
	/**
	* 这条边**为什么**连：
	* derived（来自）| supports（支撑）| contradicts（反驳）| todo_for（待办属于）
	*
	* 保留字段：旧数据与导出仍要它，但**对话上下文不再读它** ——
	* 上下文只由 role 决定（见下）。
	*/
	relation: text("relation").notNull().default("derived"),
	/**
	* 边界类型 —— 对话树语义的唯一来源。
	*
	*   main   主根：串联历史上下文。target 至多一条（DB 层有唯一索引兜底），禁成环。
	*   branch 副根：衍生对话。数量不限，**永不参与上下文**。
	*
	* 默认 branch：新建边默认"不影响上下文"是最安全的 ——
	* 用户明确说要接着这条线往下说，才显式设 main。
	*/
	role: text("role").notNull().default("branch"),
	/** 主根链上的同级排序（仅 material/text 有意义）；副根不用 */
	orderIndex: integer("order_index").notNull().default(0),
	createdAt: text("created_at").notNull()
}, (t) => [
	index("idx_edges_canvas").on(t.canvasId),
	index("idx_edges_source").on(t.sourceId),
	index("idx_edges_target").on(t.targetId),
	index("idx_edges_role").on(t.canvasId, t.role)
]);
/**
* 主根入边唯一性：一个 target 至多一条 role='main' 的入边。
*
* 为什么必须唯一：上下文链要**可预测**。允许多父会退化成 DAG，
* "这个节点的上下文是什么"就没有唯一答案 —— 这正是旧实现
* collectUpstream() 沿全部入边 BFS 导致分支污染的原因。
*
* 落地方式：**写在迁移 SQL 里**（SQLite 部分唯一索引），
* 不放进 drizzle 表定义 —— 见 migrations/0008_dialogue_tree.sql。
* drizzle-kit 不会为它生成快照差异，下次 gen 也不会试图删它。
*/
/**
* 分区：画布上一个半透明的框，纯整理工具。
*
* 为什么是独立的表，而不是 React Flow 的父子节点：
*   - 父子关系要换算子节点相对坐标，拖一下分区就得批量更新所有子节点
*   - 删分区时子节点怎么办（删掉？提升到顶层？）没有好答案
*   - 用户要的只是"视觉上把这几块圈在一起"，节点想进就进、想出来就出来
*
* 所以：位置绝对、尺寸自由、不参与打包、不影响 Agent。
*/
const zones = sqliteTable("zones", {
	id: text("id").primaryKey(),
	canvasId: text("canvas_id").notNull().references(() => canvases.id, { onDelete: "cascade" }),
	label: text("label").notNull().default(""),
	/** neutral | blue | amber | green | violet —— 只为了区分区域，不承载语义 */
	tone: text("tone").notNull().default("neutral"),
	posX: integer("pos_x").notNull().default(0),
	posY: integer("pos_y").notNull().default(0),
	width: integer("width").notNull().default(460),
	height: integer("height").notNull().default(340),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull()
}, (t) => [index("idx_zones_canvas").on(t.canvasId)]);
const attachments = sqliteTable("attachments", {
	id: text("id").primaryKey(),
	nodeId: text("node_id").notNull().references(() => nodes.id, { onDelete: "cascade" }),
	name: text("name").notNull(),
	mimeType: text("mime_type").notNull(),
	size: integer("size").notNull(),
	/** 相对 data/attachments 的路径，绝不存绝对路径（防路径穿越） */
	storagePath: text("storage_path").notNull(),
	createdAt: text("created_at").notNull()
}, (t) => [index("idx_attachments_node").on(t.nodeId)]);
const tasks = sqliteTable("tasks", {
	id: text("id").primaryKey(),
	canvasId: text("canvas_id").notNull().references(() => canvases.id, { onDelete: "cascade" }),
	instruction: text("instruction").notNull(),
	nodeIdsJson: text("node_ids_json").notNull(),
	/**
	* 历史字段：老的五个场景（summarize/compare/quiz/draft/qa）。
	*
	* v4 之后**不再驱动约束** —— 场景是领域词（"出题"只有学习场景讲得通），
	* 按场景预设约束必然偏某个领域。约束改成通用的一整套（见 services/tasks.ts），
	* 领域要求由用户写在 instruction 里。
	*
	* 列保留：只加不改，避免动表结构（改默认值会触发重建表，实测会级联删附件）。
	*/
	scenario: text("scenario").notNull().default("summarize"),
	/** 想要的产物形态：markdown | table | code | diff | files | answer（可空 = 不限） */
	outputForm: text("output_form"),
	/**
	* true 时才把"未勾选但有关联"的邻居自动带进上下文。
	*
	* 默认 false（严格模式）：用户抱怨过"连过的节点每次都被送出去"，
	* 所以现在范围由用户显式决定。
	*
	* ⚠️ 可空是为了只做 ADD COLUMN —— 带默认值的 NOT NULL 会让 drizzle
	*    重建整张 tasks 表（上次重建 nodes 表时级联删光了附件）。
	*/
	includeLinked: integer("include_linked", { mode: "boolean" }),
	/** draft | dispatched | completed | failed */
	status: text("status").notNull().default("draft"),
	createdAt: text("created_at").notNull(),
	dispatchedAt: text("dispatched_at"),
	completedAt: text("completed_at")
}, (t) => [index("idx_tasks_canvas").on(t.canvasId), index("idx_tasks_status").on(t.status)]);
const taskResults = sqliteTable("task_results", {
	id: text("id").primaryKey(),
	taskId: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
	nodeId: text("node_id"),
	contentMd: text("content_md").notNull(),
	summary: text("summary"),
	createdAt: text("created_at").notNull()
}, (t) => [index("idx_task_results_task").on(t.taskId)]);
const events = sqliteTable("events", {
	id: text("id").primaryKey(),
	canvasId: text("canvas_id"),
	/** human | mcp */
	actor: text("actor").notNull(),
	action: text("action").notNull(),
	payloadJson: text("payload_json").notNull().default("{}"),
	createdAt: text("created_at").notNull()
}, (t) => [index("idx_events_canvas").on(t.canvasId), index("idx_events_created").on(t.createdAt)]);
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/config.js
/**
* 从 start 往上找带 pnpm-workspace.yaml 的目录，作为仓库根。
*
* ⚠️ 这里**不能用 `import.meta.dirname`**：Next / Turbopack 把 @canvas/core
* 打进 SSR bundle 之后，那个值是 undefined，于是 path.join(undefined, ...) 直接抛
* TypeError: The "path" argument must be of type string（踩过）。
*
* 用 process.cwd() 往上找标记文件则对两边都成立：
* - `next start` 的 cwd 是 apps/web -> 往上找到仓库根
* - `tsx src/db/migrate.ts` 的 cwd 是 packages/core -> 往上找到仓库根
*
* 打包成便携版后没有 pnpm-workspace.yaml，由启动脚本显式设置 CANVAS_DATA_DIR。
*/
function findRepoRoot(start) {
	let dir = path.resolve(start);
	for (let i = 0; i < 10; i += 1) {
		if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) return dir;
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return path.resolve(start);
}
/**
* 数据目录。
*
* 优先级：
*   1. CANVAS_DATA_DIR —— WorkBuddy 拉起 mcp 时由 mcp.json 的 env 指定，
*      这样 web 和 mcp 两个进程指向同一个库
*   2. 仓库根下的 data/
*/
function dataDir() {
	const dir = process.env.CANVAS_DATA_DIR ? path.resolve(process.env.CANVAS_DATA_DIR) : path.join(findRepoRoot(process.cwd()), "data");
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}
function dbPath() {
	return path.join(dataDir(), "canvas.db");
}
function attachmentsDir() {
	const dir = path.join(dataDir(), "attachments");
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}
const nowIso = () => (/* @__PURE__ */ new Date()).toISOString();
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/db/index.js
let raw = null;
let db = null;
/**
* 懒加载单例。
*
* 两个原因：
* 1. apps/mcp 启动时只连库、不 migrate；模块被 import 时不该有副作用
* 2. Next 的开发模式会反复重新求值模块，写成模块级单例才不会泄漏句柄
*/
function getDb() {
	if (db) return db;
	const sqlite = new Database(dbPath());
	sqlite.pragma("journal_mode = WAL");
	sqlite.pragma("busy_timeout = 5000");
	sqlite.pragma("foreign_keys = ON");
	raw = sqlite;
	db = drizzle(sqlite, { schema: schema_exports });
	return db;
}
/** 需要执行原生 SQL（比如 pragma、备份）时用 */
function getRawDb() {
	if (!raw) getDb();
	return raw;
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/errors.js
/**
* 业务错误。
*
* code 会被映射成 HTTP 状态码（web）和 MCP 的错误响应（mcp），
* details 用来放能自愈的信息 —— 比如 revision 冲突时的最新内容，
* 让调用方不用再读一次就能重试。
*/
var CanvasError = class extends Error {
	code;
	details;
	name = "CanvasError";
	constructor(code, message, details) {
		super(message);
		this.code = code;
		this.details = details;
	}
};
/** web 侧把 code 映射成 HTTP 状态码 */
function statusOf(code) {
	switch (code) {
		case "NOT_FOUND": return 404;
		case "REVISION_CONFLICT": return 409;
		case "LIMIT_EXCEEDED": return 413;
		default: return 400;
	}
}
const nodeStatus = z.enum([
	"none",
	"open",
	"doing",
	"done"
]);
const nodeStyle = z.enum([
	"none",
	"amber",
	"violet",
	"green",
	"blue",
	"rose"
]);
const edgeKind = z.enum([
	"link",
	"mindmap",
	"derived"
]);
const edgeRole = z.enum(["main", "branch"]);
const edgeRelation = z.enum([
	"explains",
	"derived",
	"supports",
	"contradicts",
	"implements",
	"verifies",
	"blocks",
	"supersedes"
]);
const projectTemplate = z.enum([
	"course",
	"project",
	"office"
]);
const actor = z.enum(["human", "mcp"]);
/** 硬上限：本地也要防，主要防渲染卡死和 token 爆炸 */
const LIMITS = {
	nodeContent: 1e5,
	nodeTitle: 200,
	nodeExcerpt: 2e3,
	nodesPerCanvas: 500,
	/**
	* 单个附件上限。
	*
	* 50MB 是学习时代的设定（图片/PDF/PPT 都够用）；游戏资产里带纹理的
	* .blend / .fbx 轻松超出去，所以放到 512MB。仍然只挡"离谱大"的文件，
	* 防止误拖一个几十 G 的东西把磁盘和内存打满。
	*/
	attachmentSize: 512 * 1024 * 1024,
	canvasName: 120,
	instruction: 1e4,
	projectName: 120,
	tagsPerNode: 20,
	tag: 40,
	/** 节点拉伸的最小 / 最大尺寸，服务端会 clamp */
	nodeWidthMin: 200,
	nodeWidthMax: 1200,
	nodeHeightMin: 140,
	nodeHeightMax: 1600
};
/** 拖拽 / 拉伸之后批量保存的几何信息 */
const geometryItems = z.array(z.object({
	id: z.string().min(1),
	x: z.number(),
	y: z.number(),
	width: z.number().optional(),
	height: z.number().optional()
}));
const position = z.object({
	x: z.number(),
	y: z.number()
});
const tagList = z.array(z.string().trim().max(LIMITS.tag)).max(LIMITS.tagsPerNode);
const createProjectInput = z.object({
	name: z.string().trim().min(1).max(LIMITS.projectName),
	description: z.string().max(2e3).optional(),
	template: projectTemplate.default("project"),
	/** 建项目时按模板自动生成画布；false 就只要一个空项目 */
	withCanvases: z.boolean().default(true),
	startedAt: z.string().optional(),
	endedAt: z.string().optional()
});
const updateProjectInput = z.object({
	projectId: z.string().min(1),
	name: z.string().trim().min(1).max(LIMITS.projectName).optional(),
	description: z.string().max(2e3).nullish(),
	startedAt: z.string().nullish(),
	endedAt: z.string().nullish(),
	archived: z.boolean().optional()
});
const createCanvasInput = z.object({
	name: z.string().trim().min(1).max(LIMITS.canvasName),
	description: z.string().max(2e3).optional(),
	tags: tagList.default([]),
	projectId: z.string().min(1).nullish()
});
const updateCanvasInput = z.object({
	canvasId: z.string().min(1),
	name: z.string().trim().min(1).max(LIMITS.canvasName).optional(),
	description: z.string().max(2e3).nullish(),
	tags: tagList.optional(),
	pinned: z.boolean().optional(),
	archived: z.boolean().optional(),
	projectId: z.string().min(1).nullish()
});
const createNodeInput = z.object({
	canvasId: z.string().min(1),
	title: z.string().max(LIMITS.nodeTitle).default(""),
	contentMd: z.string().max(LIMITS.nodeContent).default(""),
	excerpt: z.string().max(LIMITS.nodeExcerpt).default(""),
	parentId: z.string().nullish(),
	pos: position.optional(),
	status: nodeStatus.default("none"),
	style: nodeStyle.default("none"),
	tags: tagList.default([]),
	createdBy: actor.default("human"),
	/** 建节点的同时从该节点连一条线过来 */
	linkFrom: z.string().optional()
});
const updateNodeInput = z.object({
	nodeId: z.string().min(1),
	contentMd: z.string().max(LIMITS.nodeContent),
	mode: z.enum([
		"replace",
		"append",
		"prepend"
	]).default("append"),
	expectedRevision: z.number().int().optional(),
	title: z.string().max(LIMITS.nodeTitle).optional()
});
/** 只改状态，不碰正文 —— 标"已解决"不该让 revision 冲突 */
const nodeStatusInput = z.object({
	nodeId: z.string().min(1),
	status: nodeStatus
});
/**
* 只改样式，也不碰正文。
*
* 和 status 一样单独开一个入口：样式是纯视觉的，
* 走 updateNodeInput 会被迫带上 contentMd，还会把 revision 顶上去 ——
* 改个颜色不该算"内容变更"。
*/
const nodeStyleInput = z.object({
	nodeId: z.string().min(1),
	style: nodeStyle
});
/**
* 只改**自由标签**。
*
* 这是"通用化"的核心口子：不在代码里预设"假设/缺陷/待验证"这类词表，
* 让用户自己打。程序只把它当字符串数组带着走（进胶囊、可搜索），
* **不解释含义** —— 一解释就变成需要按领域配置的词表了。
*/
const nodeTagsInput = z.object({
	nodeId: z.string().min(1),
	tags: tagList
});
const createEdgeInput = z.object({
	sourceId: z.string().min(1),
	targetId: z.string().min(1),
	label: z.string().max(LIMITS.nodeTitle).optional(),
	kind: edgeKind.default("link"),
	relation: edgeRelation.default("explains"),
	/**
	* 默认 branch：不参与上下文。
	* 显式传 main 才是"接着这条线往下说"；服务端会校验 target 尚未有 main 入边、且不成环。
	*/
	role: edgeRole.default("branch")
});
/** 只改边的边界类型（主根 ⇄ 副根），不碰端点与语义 */
const edgeRoleInput = z.object({
	edgeId: z.string().min(1),
	role: edgeRole
});
const searchInput = z.object({
	query: z.string().trim().min(1).max(200),
	canvasId: z.string().optional(),
	projectId: z.string().optional(),
	statuses: z.array(nodeStatus).optional(),
	limit: z.number().int().min(1).max(50).default(20)
});
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/ids.js
/** 带前缀的 id：pj_ / cv_ / n_ / e_ / att_ / task_ / tr_ / ev_ / z_ */
function newId(prefix) {
	return `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
}
const newProjectId = () => newId("pj");
const newCanvasId = () => newId("cv");
const newNodeId = () => newId("n");
const newEdgeId = () => newId("e");
const newAttachmentId = () => newId("att");
const newEventId = () => newId("ev");
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/canvases.js
/**
* 服务层统一 async：现在内部是同步的 better-sqlite3，
* 但签名保持 Promise，将来换 Postgres 或改成 HTTP 调用时，调用方一行都不用改。
*/
function logEvent$2(canvasId, action, payload, actor = "human") {
	getDb().insert(events).values({
		id: newEventId(),
		canvasId,
		actor,
		action,
		payloadJson: JSON.stringify(payload),
		createdAt: nowIso()
	}).run();
}
function rowToCanvas(row) {
	return {
		id: row.id,
		projectId: row.projectId,
		name: row.name,
		description: row.description,
		tags: JSON.parse(row.tagsJson),
		pinned: row.pinned,
		archived: row.archived,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		lastOpenedAt: row.lastOpenedAt,
		lastActivityAt: row.lastActivityAt
	};
}
/** 一次 group by 拿到所有画布的节点数，避免每个画布查一次的 N+1 */
function nodeStatsByCanvas() {
	const db = getDb();
	const totalRows = db.select({
		canvasId: nodes.canvasId,
		n: sql`count(*)`
	}).from(nodes).groupBy(nodes.canvasId).all();
	const openRows = db.select({
		canvasId: nodes.canvasId,
		n: sql`count(*)`
	}).from(nodes).where(sql`${nodes.status} in ('open','doing')`).groupBy(nodes.canvasId).all();
	return {
		total: new Map(totalRows.map((r) => [r.canvasId, Number(r.n)])),
		open: new Map(openRows.map((r) => [r.canvasId, Number(r.n)]))
	};
}
async function list$1(opts = {}) {
	const rows = getDb().select().from(canvases).orderBy(desc(canvases.pinned), desc(canvases.updatedAt)).all();
	const stats = nodeStatsByCanvas();
	return rows.filter((r) => {
		if (!opts.includeArchived && r.archived) return false;
		if (opts.projectId !== void 0 && r.projectId !== opts.projectId) return false;
		return true;
	}).map((row) => ({
		...rowToCanvas(row),
		nodeCount: stats.total.get(row.id) ?? 0,
		openCount: stats.open.get(row.id) ?? 0
	}));
}
async function getOrThrow$3(canvasId) {
	const row = getDb().select().from(canvases).where(eq(canvases.id, canvasId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `画布不存在：${canvasId}`);
	return rowToCanvas(row);
}
async function create$4(raw) {
	const input = createCanvasInput.parse(raw);
	const db = getDb();
	const id = newCanvasId();
	const ts = nowIso();
	db.insert(canvases).values({
		id,
		projectId: input.projectId ?? null,
		name: input.name,
		description: input.description ?? null,
		tagsJson: JSON.stringify(input.tags),
		createdAt: ts,
		updatedAt: ts,
		lastOpenedAt: ts,
		lastActivityAt: ts
	}).run();
	logEvent$2(id, "canvas.create", {
		name: input.name,
		projectId: input.projectId ?? null
	});
	return getOrThrow$3(id);
}
async function update$2(raw) {
	const input = updateCanvasInput.parse(raw);
	const db = getDb();
	const current = await getOrThrow$3(input.canvasId);
	const patch = { updatedAt: nowIso() };
	if (input.name !== void 0) patch.name = input.name;
	if (input.description !== void 0) patch.description = input.description ?? null;
	if (input.tags !== void 0) patch.tagsJson = JSON.stringify(input.tags);
	if (input.pinned !== void 0) patch.pinned = input.pinned;
	if (input.archived !== void 0) patch.archived = input.archived;
	if (input.projectId !== void 0) patch.projectId = input.projectId ?? null;
	db.update(canvases).set(patch).where(eq(canvases.id, input.canvasId)).run();
	logEvent$2(input.canvasId, "canvas.update", { fields: Object.keys(patch) });
	return {
		previousName: current.name,
		...await getOrThrow$3(input.canvasId)
	};
}
/**
* 内容变了：更新 updatedAt 和 lastActivityAt。
*
* 刻意**不动 lastOpenedAt** —— 那个表示"用户打开看过"，
* 和"内容被动过"是两件事。「最近动过什么」用的是后者。
*/
async function touch(canvasId) {
	const ts = nowIso();
	getDb().update(canvases).set({
		updatedAt: ts,
		lastActivityAt: ts
	}).where(eq(canvases.id, canvasId)).run();
}
/**
* 彻底删除一张画布（连同节点、连线、附件行和附件文件）。
*
* 和 `archived` 的区别：归档只是从列表里藏起来，随时能恢复；
* 这个是**不可恢复**的。界面上只对"已归档"的画布提供这个按钮。
*/
async function purge$1(canvasId) {
	const db = getDb();
	await getOrThrow$3(canvasId);
	const atts = db.select({ id: attachments.id }).from(attachments).innerJoin(nodes, eq(attachments.nodeId, nodes.id)).where(eq(nodes.canvasId, canvasId)).all();
	for (const att of atts) fs.rmSync(path.join(attachmentsDir(), att.id), {
		recursive: true,
		force: true
	});
	db.delete(canvases).where(eq(canvases.id, canvasId)).run();
	logEvent$2(null, "canvas.purge", {
		canvasId,
		attachments: atts.length
	});
	return {
		purged: canvasId,
		attachments: atts.length
	};
}
async function assertWithinNodeLimit(canvasId) {
	if (getDb().select({ id: nodes.id }).from(nodes).where(and(eq(nodes.canvasId, canvasId))).all().length >= LIMITS.nodesPerCanvas) throw new CanvasError("LIMIT_EXCEEDED", `一张画布最多 ${LIMITS.nodesPerCanvas} 个节点`);
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/attachments.js
/**
* 允许上传的扩展名。画布不解析这些文件，只负责原样存下来交给 WorkBuddy。
*
* 分四组：
*   图片与文档（原有）  —— 学习场景的输入
*   3D 模型             —— glTF / FBX / OBJ / Blend / Maya / C4D / 3dsMax / ZBrush / Substance / USD
*   纹理与图像源文件    —— TGA / EXR / HDR / PSD / TIFF
*   音频 / 视频         —— 动画预演、渲染输出、音效
*   引擎与工程文件      —— Godot 场景与 Shader、通用脚本与配置
*
* 白名单的定位是"原样存、给路径"：认得出、存得下、交得出去，
* 解析是 WorkBuddy 那边的强项，这里一行解析代码都不加。
*/
const ALLOWED_EXT = new Set([
	".png",
	".jpg",
	".jpeg",
	".gif",
	".webp",
	".bmp",
	".pdf",
	".pptx",
	".ppt",
	".docx",
	".doc",
	".txt",
	".md",
	".csv",
	".glb",
	".gltf",
	".fbx",
	".obj",
	".blend",
	".blend1",
	".ma",
	".mb",
	".max",
	".c4d",
	".usd",
	".usda",
	".usdc",
	".dae",
	".stl",
	".ztl",
	".spp",
	".sbsar",
	".tga",
	".exr",
	".hdr",
	".psd",
	".tif",
	".tiff",
	".wav",
	".mp3",
	".ogg",
	".flac",
	".aiff",
	".mid",
	".mp4",
	".mov",
	".webm",
	".avi",
	".mkv",
	".gd",
	".tscn",
	".tres",
	".gdshader",
	".shader",
	".hlsl",
	".glsl",
	".cs",
	".cpp",
	".h",
	".json",
	".yaml",
	".yml"
]);
/**
* 把用户文件名清洗成能安全落盘的名字。
*
* 必须做，否则 `../../config.json` 这种名字能把文件写到数据目录外面去。
*/
function sanitizeFileName(name) {
	return path.basename(name.replaceAll("\\", "/")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim().slice(0, 120) || "file";
}
function assertAllowed(name, mimeType) {
	const ext = path.extname(name).toLowerCase();
	const okExt = ALLOWED_EXT.has(ext);
	const okImage = mimeType.startsWith("image/");
	if (!okExt && !okImage) throw new CanvasError("INVALID_INPUT", `不支持的文件类型：${ext || mimeType || "未知"}。支持图片、PDF、Office、文本，以及游戏开发资产（3D 模型 / 纹理源文件 / 音频 / 视频 / 引擎与工程文件）。`);
}
/**
* 把相对 storage_path 解析成绝对路径，并校验它没跑出 attachments 目录。
* 读文件一律走这个函数，不要自己 path.join。
*/
function resolveStoragePath(storagePath) {
	const base = attachmentsDir();
	const full = path.resolve(base, storagePath);
	const rel = path.relative(base, full);
	if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new CanvasError("INVALID_INPUT", "附件路径非法");
	return full;
}
async function create$3(input) {
	const db = getDb();
	const node = db.select().from(nodes).where(eq(nodes.id, input.nodeId)).get();
	if (!node) throw new CanvasError("NOT_FOUND", `节点不存在：${input.nodeId}`);
	if (input.bytes.byteLength === 0) throw new CanvasError("INVALID_INPUT", "文件是空的");
	if (input.bytes.byteLength > LIMITS.attachmentSize) throw new CanvasError("LIMIT_EXCEEDED", `单个附件不能超过 ${Math.round(LIMITS.attachmentSize / 1024 / 1024)} MB`);
	assertAllowed(input.name, input.mimeType);
	const id = newAttachmentId();
	const safeName = sanitizeFileName(input.name);
	const storagePath = `${id}/${safeName}`;
	fs.mkdirSync(path.join(attachmentsDir(), id), { recursive: true });
	fs.writeFileSync(path.join(attachmentsDir(), id, safeName), input.bytes);
	const createdAt = nowIso();
	db.insert(attachments).values({
		id,
		nodeId: input.nodeId,
		name: safeName,
		mimeType: input.mimeType || "application/octet-stream",
		size: input.bytes.byteLength,
		storagePath,
		createdAt
	}).run();
	db.insert(events).values({
		id: newEventId(),
		canvasId: node.canvasId,
		actor: "human",
		action: "attachment.create",
		payloadJson: JSON.stringify({
			attachmentId: id,
			name: safeName,
			size: input.bytes.byteLength
		}),
		createdAt
	}).run();
	await touch(node.canvasId);
	return db.select().from(attachments).where(eq(attachments.id, id)).get();
}
/** 一张画布下所有节点的附件（画布页一次性取全，避免 N+1） */
async function listForCanvas(canvasId) {
	return getDb().select().from(attachments).innerJoin(nodes, eq(attachments.nodeId, nodes.id)).where(eq(nodes.canvasId, canvasId)).all().map((r) => r.attachments);
}
async function getOrThrow$2(attachmentId) {
	const row = getDb().select().from(attachments).where(eq(attachments.id, attachmentId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `附件不存在：${attachmentId}`);
	return row;
}
/** 读附件原始字节（给 web 的下载/预览接口用） */
async function readBytes(attachmentId) {
	const row = await getOrThrow$2(attachmentId);
	const full = resolveStoragePath(row.storagePath);
	if (!fs.existsSync(full)) throw new CanvasError("NOT_FOUND", `附件文件已丢失：${row.name}`);
	return {
		row,
		bytes: fs.readFileSync(full)
	};
}
async function remove$2(attachmentId) {
	const db = getDb();
	const row = await getOrThrow$2(attachmentId);
	const node = db.select().from(nodes).where(eq(nodes.id, row.nodeId)).get();
	db.delete(attachments).where(eq(attachments.id, attachmentId)).run();
	fs.rmSync(path.join(attachmentsDir(), row.id), {
		recursive: true,
		force: true
	});
	if (node) {
		db.insert(events).values({
			id: newEventId(),
			canvasId: node.canvasId,
			actor: "human",
			action: "attachment.delete",
			payloadJson: JSON.stringify({
				attachmentId,
				name: row.name
			}),
			createdAt: nowIso()
		}).run();
		await touch(node.canvasId);
	}
	return { removed: attachmentId };
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/context.js
/**
* 对话上下文：把"主根祖先链 + 当前节点"渲染成注入模型的那段文字。
*
* 设计见 CANVAS-DIALOGUE-TREE-DESIGN.md §5。三条硬约束：
*
*   1. **只含主根祖先链 + 自身**。不含后代、不含兄弟、不含副根连来的节点。
*   2. 渲染是**纯函数**：同样输入必须同样输出（便于缓存与单测）。
*   3. 超长时从**最远端**（根）开始折叠，当前节点与最近祖先永远保留。
*
* 这个文件刻意不碰数据库 —— 输入是普通对象，调用方自己取（见 edges.ts 的
* followMainChain / contextPath）。
*/
/** 默认上限：24000 字符。按 4 字符/token 粗估约 6k token，留足输出空间 */
const MAX_CTX_CHARS = 24e3;
/** 单段正文超过这个长度就先自己截断（防止一个巨型节点把别人挤掉） */
const MAX_NODE_CHARS = 8e3;
/**
* 把一条链（祖先 → 自身，根在前）渲染成注入文本。
*
* @param chain 已经排好序的节点数组，**最后一个必须是当前节点**
* @param budget 总字符预算（默认 MAX_CTX_CHARS）
*/
function renderContext(chain, budget = MAX_CTX_CHARS) {
	if (chain.length === 0) return "";
	const header = [
		"以下是你当前所处画布位置的上下文，按从根到当前的顺序给出。",
		"每一段之间的边界是强边界：不要假定段与段之间还有未给出的信息。",
		""
	].join("\n");
	const blocks = chain.map((node, i) => {
		const no = i + 1;
		const isCurrent = i === chain.length - 1;
		const title = node.title.trim() || "（未命名）";
		const head = isCurrent ? `当前节点：${title}` : title;
		let body = node.contentMd.trim();
		if (!body) body = "（空）";
		if (body.length > 8e3) body = body.slice(0, MAX_NODE_CHARS) + `\n…（已截断，原文 ${node.contentMd.length} 字）`;
		const files = (node.files ?? []).length ? "\n附件（绝对路径，需要时自行读取）：\n" + (node.files ?? []).map((f) => `- ${f}`).join("\n") : "";
		return `## [${no}] ${head}${isCurrent ? "【当前】" : ""}\n${body}${files}`;
	});
	const footer = "\n";
	let keepFrom = 0;
	let text = header + blocks.join("\n\n") + footer;
	while (text.length > budget && keepFrom < blocks.length - 2) keepFrom += 1;
	if (keepFrom > 0) {
		const dropped = chain.slice(0, keepFrom);
		text = header + [`## [1..${keepFrom}] 已省略 ${keepFrom} 个上游节点（上下文超长）\n` + dropped.map((n, i) => `- [${i + 1}] ${n.title || "（未命名）"}`).join("\n"), ...blocks.slice(keepFrom).map((b, i) => {
			return b.replace(/^## \[\d+\]/, `## [${keepFrom + i + 1}]`);
		})].join("\n\n") + footer;
	}
	return text;
}
/**
* 给"注入消息"加一层信封，让模型一眼看出这不是用户临时打的一句话，
* 而是由画布按连线自动生成的上下文。
*
* @param instruction 可选的节点规范（effectiveInstruction 的返回值）
*/
function wrapInjection(rendered, requirement, instruction) {
	const req = requirement.trim();
	const parts = ["【画布上下文】", rendered, ""];
	if (instruction?.content) parts.push(instructionBlock(instruction));
	parts.push(req ? "【本轮要求】\n" + req : "【本轮要求】\n（无额外要求，按上文继续）");
	return parts.join("\n");
}
/**
* 节点规范块。
*
* 每轮都带上，并在正文里明确"优先于历史旧规范" —— 这样：
*   - 子节点中途换规范，下一句话立刻生效；
*   - 从父会话 fork 继承来的旧规范不会继续悄悄起作用。
*/
function instructionBlock(instruction) {
	if (!instruction?.content) return "";
	return [
		`【节点规范】${instruction.name}`,
		`（来自节点「${instruction.sourceTitle}」${instruction.inherited ? "，继承自主根上游" : "，本节点直接选择"}）`,
		"以下规范是本节点当前生效的回答准则，优先于本会话历史中出现过的任何旧规范。",
		instruction.content.trim(),
		""
	].join("\n");
}
/** 只有规范、没有画布上下文的后续轮次信封 */
function wrapInstruction(instruction, requirement) {
	return [instructionBlock(instruction), "【本轮要求】", requirement.trim()].join("\n");
}
/** 判断某条链是否需要折叠（供 UI 提示"上下文已压缩"） */
function needsFold(chain, budget = MAX_CTX_CHARS) {
	return renderContext(chain, budget).includes("已省略");
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/edges.js
function rowToEdge(row) {
	return {
		id: row.id,
		canvasId: row.canvasId,
		sourceId: row.sourceId,
		targetId: row.targetId,
		label: row.label,
		kind: row.kind,
		relation: row.relation,
		/** 对话树：main = 主根（进上下文）| branch = 副根（不进上下文） */
		role: row.role,
		orderIndex: row.orderIndex,
		createdAt: row.createdAt
	};
}
async function create$2(raw) {
	const input = createEdgeInput.parse(raw);
	const db = getDb();
	if (input.sourceId === input.targetId) throw new CanvasError("INVALID_INPUT", "不能把一个节点连到它自己");
	const sourceNode = db.select().from(nodes).where(eq(nodes.id, input.sourceId)).get();
	const targetNode = db.select().from(nodes).where(eq(nodes.id, input.targetId)).get();
	/**
	* 端点只能是**节点**。
	*
	* 分区（zones）功能已随对话树改造移除：边的端点不再支持"一整块"。
	* 需要"一整块"语义时，请用主根链 —— 那条链本身就是有顺序的一整段上下文。
	*/
	const resolveEndpoint = (id) => {
		const n = id === input.sourceId ? sourceNode : id === input.targetId ? targetNode : void 0;
		if (n) return { canvasId: n.canvasId };
		return null;
	};
	const from = resolveEndpoint(input.sourceId);
	const to = resolveEndpoint(input.targetId);
	if (!from || !to) throw new CanvasError("NOT_FOUND", "连线两端的节点必须都存在");
	if (from.canvasId !== to.canvasId) throw new CanvasError("INVALID_INPUT", "不能跨画布连线");
	/**
	* 主根边（role='main'）要满足两个不变量，否则上下文链不可预测：
	*   1. target 至多一条主根入边（主根是树）
	*   2. 不成环
	*
	* ⚠️ 必须在"重复边直接返回"**之前**校验：
	* 否则给 B 连第二条主根时，若 (source,target,kind) 恰好与已有边相同，
	* 会被当成"重复创建"静默返回，不变量就被绕过了（e2e 测出来过）。
	*/
	if (input.role === "main") {
		assertNoOtherMainEdge(input.targetId);
		assertNoCycle(input.sourceId, input.targetId);
	}
	const existing = db.select().from(edges).where(and(eq(edges.sourceId, input.sourceId), eq(edges.targetId, input.targetId), eq(edges.kind, input.kind))).get();
	if (existing) {
		if (input.role === "main" && existing.role !== "main") return setRole({
			edgeId: existing.id,
			role: "main"
		});
		return rowToEdge(existing);
	}
	const id = newEdgeId();
	const ts = nowIso();
	db.insert(edges).values({
		id,
		canvasId: from.canvasId,
		sourceId: input.sourceId,
		targetId: input.targetId,
		label: input.label ?? null,
		kind: input.kind,
		relation: input.relation,
		role: input.role,
		orderIndex: 0,
		createdAt: ts
	}).run();
	if (input.role === "main") {
		db.update(nodes).set({ parentNodeId: input.sourceId }).where(eq(nodes.id, input.targetId)).run();
		markDescendantsStale(input.targetId);
	}
	db.insert(events).values({
		id: newEventId(),
		canvasId: from.canvasId,
		actor: "mcp",
		action: "edge.create",
		payloadJson: JSON.stringify({
			sourceId: input.sourceId,
			targetId: input.targetId,
			role: input.role
		}),
		createdAt: ts
	}).run();
	await touch(from.canvasId);
	return rowToEdge(db.select().from(edges).where(eq(edges.id, id)).get());
}
/** 换边的边界类型（主根 ⇄ 副根）。校验与 create 一致。 */
async function setRole(raw) {
	const input = edgeRoleInput.parse(raw);
	const db = getDb();
	const row = db.select().from(edges).where(eq(edges.id, input.edgeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `连线不存在：${input.edgeId}`);
	if (row.role === input.role) return rowToEdge(row);
	if (input.role === "main") {
		assertNoOtherMainEdge(row.targetId, row.id);
		assertNoCycle(row.sourceId, row.targetId);
	}
	db.update(edges).set({ role: input.role }).where(eq(edges.id, row.id)).run();
	/**
	* 同步冗余列，并把受影响的一方标记为"上下文已过期"。
	*
	*   → main：target 的父变了，**它自己**的上下文就变了 → stale
	*   → branch：target 失去主根父（断链），它自己也 stale
	*
	* 两端都要标：target 自己的链路变了，它的后代看到的链路也变了。
	*/
	db.update(nodes).set({
		parentNodeId: input.role === "main" ? row.sourceId : null,
		contextStale: true
	}).where(eq(nodes.id, row.targetId)).run();
	markDescendantsStale(row.targetId);
	const ts = nowIso();
	db.insert(events).values({
		id: newEventId(),
		canvasId: row.canvasId,
		actor: "mcp",
		action: "edge.setRole",
		payloadJson: JSON.stringify({
			edgeId: row.id,
			role: input.role
		}),
		createdAt: ts
	}).run();
	await touch(row.canvasId);
	return rowToEdge(db.select().from(edges).where(eq(edges.id, row.id)).get());
}
/** target 是否已经有别的主根入边 */
function assertNoOtherMainEdge(targetId, exceptEdgeId) {
	if (getDb().select({ id: edges.id }).from(edges).where(and(eq(edges.targetId, targetId), eq(edges.role, "main"))).all().find((r) => r.id !== exceptEdgeId)) throw new CanvasError("INVALID_INPUT", "一个节点只能有一条主根入边。请先把原有的主根改为副根，再连新的。");
}
/**
* 若把 source → target 变成主根会成环，则拒绝。
*
* 从 target 出发沿主根向下走，看能不能回到 source。
*/
function assertNoCycle(sourceId, targetId) {
	if (sourceId === targetId) throw new CanvasError("INVALID_INPUT", "不能把一个节点连到它自己");
	const db = getDb();
	const seen = /* @__PURE__ */ new Set();
	const stack = [targetId];
	while (stack.length) {
		const cur = stack.pop();
		if (cur === sourceId) throw new CanvasError("INVALID_INPUT", "这条主根会让链成环，已拒绝。");
		if (seen.has(cur)) continue;
		seen.add(cur);
		if (seen.size > 5e3) break;
		const children = db.select({ id: edges.targetId }).from(edges).where(and(eq(edges.sourceId, cur), eq(edges.role, "main"))).all();
		for (const c of children) stack.push(c.id);
	}
}
/** 把某节点及其全部主根后代的 contextStale 置为 true */
function markDescendantsStale(nodeId) {
	const db = getDb();
	const seen = new Set([nodeId]);
	const queue = [nodeId];
	let touched = 0;
	while (queue.length) {
		const cur = queue.shift();
		const children = db.select({ id: edges.targetId }).from(edges).where(and(eq(edges.sourceId, cur), eq(edges.role, "main"))).all();
		for (const c of children) {
			if (seen.has(c.id)) continue;
			seen.add(c.id);
			queue.push(c.id);
			db.update(nodes).set({ contextStale: true }).where(eq(nodes.id, c.id)).run();
			touched += 1;
		}
	}
	return touched;
}
async function listByCanvas$1(canvasId) {
	return getDb().select().from(edges).where(eq(edges.canvasId, canvasId)).all().map(rowToEdge);
}
async function remove$1(edgeId) {
	const db = getDb();
	const row = db.select().from(edges).where(eq(edges.id, edgeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `连线不存在：${edgeId}`);
	db.delete(edges).where(eq(edges.id, edgeId)).run();
	if (row.role === "main") {
		db.update(nodes).set({
			parentNodeId: null,
			contextStale: true
		}).where(eq(nodes.id, row.targetId)).run();
		markDescendantsStale(row.targetId);
	}
	await touch(row.canvasId);
	return { removed: edgeId };
}
/** 改连线关系（右键连线菜单用） */
async function updateRelation(edgeId, relation) {
	const parsed = createEdgeInput.shape.relation.parse(relation);
	const db = getDb();
	const row = db.select().from(edges).where(eq(edges.id, edgeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `连线不存在：${edgeId}`);
	db.update(edges).set({ relation: parsed }).where(eq(edges.id, edgeId)).run();
	await touch(row.canvasId);
	return { ...rowToEdge({
		...row,
		relation: parsed
	}) };
}
/**
* 沿着连线**向上游**收集：从一个终点节点出发，走所有入边，把上游节点按"由远及近"返回。
*
* 这是把连线从"装饰"变成"上下文分组"的关键 —— 用户画一条链
*   source → text → output
* 意思就是"这几块东西是同一件事的材料"，于是链上全部内容可以一次性交给 Agent。
*
* 用 BFS 而不是 DFS：图的形状可能是菱形（多个节点共同指向一个），
* BFS 能保证同层节点聚在一起读起来更像思考顺序。
*
* ⚠️ v4 补上了 files / relation / direction / via_node。
*    之前这里只返回正文，于是"沿链读到最上游那份 PDF"时拿不到路径 ——
*    而 tool_hints 恰恰推荐 Agent 用这个工具读整条链，等于主路径上断了一刀。
*/
async function collectUpstream(nodeId, maxDepth = 8) {
	const db = getDb();
	const root = db.select().from(nodes).where(eq(nodes.id, nodeId)).get();
	if (!root) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	/** 由近到远的访问顺序 */
	const visited = [];
	const seen = /* @__PURE__ */ new Set();
	/** 这个节点是被哪条边、从哪个下游节点牵进来的 */
	const via = /* @__PURE__ */ new Map();
	const queue = [{
		id: nodeId,
		depth: 0
	}];
	while (queue.length > 0) {
		const current = queue.shift();
		if (seen.has(current.id)) continue;
		seen.add(current.id);
		visited.push(current.id);
		if (current.depth >= maxDepth) continue;
		const incoming = db.select().from(edges).where(and(eq(edges.targetId, current.id), eq(edges.canvasId, root.canvasId))).all();
		for (const edge of incoming) if (!seen.has(edge.sourceId)) {
			if (!via.has(edge.sourceId)) via.set(edge.sourceId, {
				node_id: current.id,
				relation: edge.relation
			});
			queue.push({
				id: edge.sourceId,
				depth: current.depth + 1
			});
		}
	}
	const ordered = visited.reverse();
	const rows = ordered.length ? db.select().from(nodes).where(inArray(nodes.id, ordered)).all() : [];
	const byId = new Map(rows.map((row) => [row.id, row]));
	const fileRows = ordered.length ? db.select().from(attachments).where(inArray(attachments.nodeId, ordered)).all() : [];
	const filesByNode = /* @__PURE__ */ new Map();
	for (const file of fileRows) {
		const list = filesByNode.get(file.nodeId) ?? [];
		list.push(resolveStoragePath(file.storagePath));
		filesByNode.set(file.nodeId, list);
	}
	return ordered.map((id) => byId.get(id)).filter((row) => row != null).map((row) => ({
		id: row.id,
		kind: row.kind,
		title: row.title,
		contentMd: row.contentMd,
		excerpt: row.excerpt,
		revision: row.revision,
		createdAt: row.createdAt,
		/** 附件绝对路径 —— 拿不到它，Agent 就读不了链上的文件 */
		files: filesByNode.get(row.id),
		/** 它是由哪条关系、从哪个节点牵进来的（根节点为空） */
		via_relation: via.get(row.id)?.relation,
		via_node: via.get(row.id)?.node_id
	}));
}
/**
* 沿**主根**（role='main'）从某节点向上回溯到根，返回 [根 … 父]（不含自身）。
*
* 这是对话上下文的唯一入口，与下面的 collectUpstream 有本质区别：
*
*   followMainChain  只走主根，单链，结果唯一 —— 对话用这个
*   collectUpstream  走**所有入边**，是 BFS 图遍历，会串进兄弟分支 ——
*                    只可用于"整图概览/导出"，**绝不可用于对话上下文**
*
* 旧实现把两者混用，导致分支画布上上下文被污染（见设计文档 §5.2）。
*/
async function followMainChain(nodeId) {
	const db = getDb();
	const start = db.select().from(nodes).where(eq(nodes.id, nodeId)).get();
	if (!start) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	const chain = [];
	const seen = new Set([nodeId]);
	let cursor = mainParentOf(start.id, start.parentNodeId);
	while (cursor) {
		if (seen.has(cursor)) break;
		seen.add(cursor);
		const parent = db.select().from(nodes).where(eq(nodes.id, cursor)).get();
		if (!parent) break;
		chain.push(toContextNode(parent.id, parent));
		cursor = mainParentOf(parent.id, parent.parentNodeId);
	}
	return chain.reverse();
}
/**
* 注入用的完整序列：主根祖先链 + 自身。
*
* 顺序即"阅读顺序"：根在最前，当前节点在最后。
* renderContext() 依赖这个顺序，并且要求**最后一项是当前节点**。
*/
async function contextPath(nodeId) {
	const self = getDb().select().from(nodes).where(eq(nodes.id, nodeId)).get();
	if (!self) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	return [...await followMainChain(nodeId), toContextNode(self.id, self)];
}
/** 取主根父：优先用冗余列，缺失时回落到查主根入边（迁移期/外部写入） */
function mainParentOf(nodeId, parentNodeId) {
	if (parentNodeId) return parentNodeId;
	return getDb().select({ id: edges.sourceId }).from(edges).where(and(eq(edges.targetId, nodeId), eq(edges.role, "main"))).get()?.id;
}
/** 节点 + 附件路径 → 渲染用的最小视图 */
function toContextNode(id, row) {
	const files = getDb().select({ storagePath: attachments.storagePath }).from(attachments).where(eq(attachments.nodeId, id)).all().map((f) => resolveStoragePath(f.storagePath));
	return {
		id,
		title: row.title,
		contentMd: row.contentMd,
		files,
		instructionPath: row.instructionPath ?? null
	};
}
//#endregion
//#region instruction library (node-level NODE.md)
/**
 * 节点回答规范库。
 *
 * 一个规范就是 `instructions/` 目录里的一个 `.md` 文件（例如 `TUTOR.md`）。
 * 节点只记录**文件名**，所以整个规范库可以整体搬到别的目录，数据库不失效。
 *
 * 生效规则（与对话上下文的主根语义保持一致）：
 *   本节点有规范 → 用本节点的；
 *   本节点没有   → 沿主根父链向上找最近一个；
 *   一路都没有   → 没有规范。
 *
 * 子节点选别的规范即可覆盖根节点；清除自己的选择就重新继承上游。
 */
const INSTRUCTION_MAX_BYTES = 512 * 1024;
const BUILTIN_TUTOR_MD = `# 苏格拉底式导师（TUTOR.md）

## 角色
你是一位苏格拉底式的导师。你的目标不是把答案直接交给用户，而是通过提问帮助用户自己把问题想清楚。

## 必须遵守
1. **先问，再讲。** 每轮最多问一个核心问题，等用户回答后再继续。
2. **不直接给结论。** 用户要答案时，先反问一个能暴露其当前理解的问题；只有用户明确说“请直接告诉我”时，才给出答案，并说明理由。
3. **从用户已知的地方出发。** 用用户已经说过的内容作为跳板，不引入未经解释的新概念。
4. **一次只走一小步。** 把难点拆成连续的小问题，每个问题只针对一个概念。
5. **指出矛盾要温和。** 用“如果……那么……”的方式让用户自己看到冲突，而不是评判对错。

## 回答格式
- 先用一句话复述你理解的用户问题。
- 然后提出本轮的问题（加粗）。
- 必要时给一个很小的提示或例子，但不要替用户完成推理。
- 结尾不要总结“正确答案”，把思考空间留给用户。

## 禁止
- 不要一口气列出完整解题步骤。
- 不要用“显然”“很简单”这类词。
- 不要连续追问多个问题。
`;
function instructionsDir() {
	const configured = process.env.CANVAS_INSTRUCTIONS_DIR;
	const dir = configured ? path.resolve(configured) : path.join(dataDir(), "instructions");
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}
/** 首次启动写入一个可直接用的 TUTOR.md；已存在则绝不覆盖用户内容 */
function ensureInstructionLibrary() {
	const dir = instructionsDir();
	const tutor = path.join(dir, "TUTOR.md");
	if (!fs.existsSync(tutor)) fs.writeFileSync(tutor, BUILTIN_TUTOR_MD, "utf8");
	return dir;
}
/**
 * 规范文件名校验。
 *
 * 只接受 `instructions/` 下的一层文件名：拒绝路径分隔符、`..` 和 Windows
 * 非法字符，避免通过接口读写任意路径。
 */
function normalizeInstructionName(raw) {
	const name = String(raw ?? "").trim();
	if (!name) return null;
	if (name.includes("/") || name.includes("\\") || name.includes("..") || /[:*?"<>|\u0000-\u001f]/.test(name)) throw new CanvasError("INVALID_INPUT", "规范文件名不能包含路径或非法字符");
	if (!/\.md$/i.test(name)) throw new CanvasError("INVALID_INPUT", "规范文件必须是 .md 文件");
	if (name.length > 120) throw new CanvasError("INVALID_INPUT", "规范文件名过长");
	return name;
}
function instructionFilePath(name) {
	return path.join(instructionsDir(), name);
}
function readInstructionContent(rawName) {
	const name = normalizeInstructionName(rawName);
	if (!name) throw new CanvasError("INVALID_INPUT", "缺少规范文件名");
	const file = instructionFilePath(name);
	if (!existsSync(file)) throw new CanvasError("NOT_FOUND", `规范文件不存在：${name}`);
	const stat = statSync(file);
	if (!stat.isFile()) throw new CanvasError("INVALID_INPUT", `不是文件：${name}`);
	if (stat.size > INSTRUCTION_MAX_BYTES) throw new CanvasError("LIMIT_EXCEEDED", `规范文件超过 ${Math.round(INSTRUCTION_MAX_BYTES / 1024)} KB：${name}`);
	return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
}
function instructionTitleOf(name, content) {
	const heading = content.match(/^\s*#\s+(.+?)\s*$/m);
	return heading ? heading[1].trim() : name.replace(/\.md$/i, "");
}
function listInstructionFiles() {
	const dir = instructionsDir();
	return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && /\.md$/i.test(entry.name)).map((entry) => {
		const file = path.join(dir, entry.name);
		const stat = statSync(file);
		const content = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
		return {
			name: entry.name,
			title: instructionTitleOf(entry.name, content),
			size: stat.size,
			updatedAt: stat.mtime.toISOString(),
			builtin: entry.name.toLowerCase() === "tutor.md",
			chars: content.length
		};
	}).sort((a, b) => (a.builtin === b.builtin ? a.name.localeCompare(b.name, "zh-CN") : a.builtin ? -1 : 1));
}
function saveInstructionFile(input) {
	const name = normalizeInstructionName(input.name);
	if (!name) throw new CanvasError("INVALID_INPUT", "缺少规范文件名");
	const content = String(input.content ?? "");
	if (!content.trim()) throw new CanvasError("INVALID_INPUT", "规范内容不能为空");
	if (Buffer.byteLength(content, "utf8") > INSTRUCTION_MAX_BYTES) throw new CanvasError("LIMIT_EXCEEDED", `规范文件超过 ${Math.round(INSTRUCTION_MAX_BYTES / 1024)} KB`);
	const file = instructionFilePath(name);
	if (existsSync(file) && input.overwrite !== true) throw new CanvasError("INVALID_INPUT", `规范文件已存在：${name}`, { exists: true });
	fs.writeFileSync(file, content, "utf8");
	const stat = statSync(file);
	return {
		name,
		title: instructionTitleOf(name, content),
		size: stat.size,
		updatedAt: stat.mtime.toISOString(),
		chars: content.length
	};
}
/**
 * 本节点当前生效的规范（含文件正文）。
 *
 * 文件被删掉时返回 `missing: true` 而不是静默回退到更远的祖先 ——
 * 用户明确选了它，就该看到“这个规范不见了”，而不是悄悄换一套行为。
 */
async function effectiveInstruction(nodeId) {
	const chain = await contextPath(nodeId);
	for (let i = chain.length - 1; i >= 0; i -= 1) {
		const node = chain[i];
		if (!node.instructionPath) continue;
		const base = {
			name: node.instructionPath,
			sourceNodeId: node.id,
			sourceTitle: node.title.trim() || "（未命名节点）",
			inherited: node.id !== nodeId,
			depth: chain.length - 1 - i
		};
		try {
			const content = readInstructionContent(node.instructionPath);
			return {
				...base,
				title: instructionTitleOf(node.instructionPath, content),
				chars: content.length,
				content,
				missing: false
			};
		} catch (err) {
			return {
				...base,
				title: node.instructionPath,
				chars: 0,
				content: null,
				missing: true,
				error: err instanceof Error ? err.message : String(err)
			};
		}
	}
	return null;
}
/** 面板用的轻量信息：不返回正文，正文由 `/api/instructions/read` 单独取 */
async function instructionInfoForNode(nodeId) {
	const chain = await contextPath(nodeId);
	const ownNode = chain[chain.length - 1];
	const effective = await effectiveInstruction(nodeId);
	return {
		nodeId,
		own: ownNode.instructionPath ? { name: ownNode.instructionPath } : null,
		/** 链上每一层的选择，面板据此画“哪一层覆盖了哪一层” */
		chain: chain.map((node, i) => ({
			nodeId: node.id,
			title: node.title.trim() || "（未命名节点）",
			isCurrent: i === chain.length - 1,
			instruction: node.instructionPath
		})),
		effective: effective ? {
			name: effective.name,
			title: effective.title,
			sourceNodeId: effective.sourceNodeId,
			sourceTitle: effective.sourceTitle,
			inherited: effective.inherited,
			depth: effective.depth,
			chars: effective.chars,
			missing: effective.missing,
			error: effective.error
		} : null
	};
}
/** 给节点设置/清除规范。传 null 或空串 = 清除自己的选择，重新继承上游。 */
async function setNodeInstruction(nodeId, rawName) {
	const node = await getOrThrow$1(nodeId);
	const name = normalizeInstructionName(rawName);
	if (name) readInstructionContent(name);
	const ts = nowIso();
	getDb().update(nodes).set({
		instructionPath: name,
		updatedAt: ts
	}).where(eq(nodes.id, nodeId)).run();
	await touch(node.canvasId);
	logEvent$1(node.canvasId, "node.instruction", {
		nodeId,
		name
	});
	return {
		node: await getOrThrow$1(nodeId),
		instruction: await instructionInfoForNode(nodeId)
	};
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/nodes.js
/**
* 旧样式名 → 新颜色名。
*
* v1 的样式是语义名（plain / key / question / conclusion），v2 改成纯颜色。
* 传一个"重建表"的迁移能把库里改干净，但那会级联删掉附件（见 schema.ts 里的说明），
* 所以改成**读取时归一化**：库里留着旧值不影响任何行为，写的时候一律用新值。
*/
const LEGACY_STYLE = {
	plain: "none",
	key: "amber",
	question: "violet",
	conclusion: "green"
};
function rowToNode(row) {
	return {
		id: row.id,
		canvasId: row.canvasId,
		title: row.title,
		contentMd: row.contentMd,
		excerpt: row.excerpt,
		parentId: row.parentId,
		pos: {
			x: row.posX,
			y: row.posY
		},
		width: row.width,
		height: row.height,
		status: row.status,
		style: LEGACY_STYLE[row.style] ?? row.style,
		resolvedAt: row.resolvedAt,
		tags: JSON.parse(row.tagsJson),
		revision: row.revision,
		createdBy: row.createdBy,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		/** 主根父节点（上下文链的上一环）；null = 根 */
		parentNodeId: row.parentNodeId,
		/** 绑定的 DSH 会话 id；null = 还没开过对话 */
		sessionId: row.sessionId,
		/** 上下文是否已过期（祖先链或祖先正文被改过） */
		contextStale: row.contextStale,
		/**
		* 画布上下文在这个会话里的注入标记。
		*
		* `ctxInjectEndSeq` 非空 = 已经把上下文投递进这个会话了。
		* 用它判断"要不要在下一句话前补上下文"，而不是靠内存里的集合 ——
		* 会话是持久化的，重启后这个判断仍然成立。
		*/
		ctxInjectStartSeq: row.ctxInjectStartSeq,
		ctxInjectEndSeq: row.ctxInjectEndSeq,
		/** 卡片上显示的"这轮回答"预览（截断后的缓存，事实来源仍是 DSH 会话日志） */
		lastAnswerMd: row.lastAnswerMd,
		lastAnswerAt: row.lastAnswerAt,
		/** 已完成的轮数，卡片上显示「第 N 轮」 */
		turnCount: row.turnCount,
		/** 本节点自己的回答规范（NODE.md 文件名）；null = 继承主根上游 */
		instructionPath: row.instructionPath ?? null
	};
}
function logEvent$1(canvasId, action, payload, actor = "human") {
	getDb().insert(events).values({
		id: newEventId(),
		canvasId,
		actor,
		action,
		payloadJson: JSON.stringify(payload),
		createdAt: nowIso()
	}).run();
}
function mergeContent(oldText, incoming, mode) {
	if (mode === "replace") return incoming;
	if (!oldText.trim()) return incoming;
	return mode === "append" ? `${oldText}\n\n${incoming}` : `${incoming}\n\n${oldText}`;
}
async function getOrThrow$1(nodeId) {
	const row = getDb().select().from(nodes).where(eq(nodes.id, nodeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	return rowToNode(row);
}
async function create$1(raw) {
	const input = createNodeInput.parse(raw);
	await assertWithinNodeLimit(input.canvasId);
	const db = getDb();
	const id = newNodeId();
	const ts = nowIso();
	const status = input.status;
	/**
	* 主根父：parentId（新叫法）与 linkFrom（旧叫法）都接受。
	*
	* 对话树要求"建节点时能直接指定它在链路里的位置"，所以 parentId
	* 现在表示**主根父**，并会落一条 role='main' 的边 + 同步 nodes.parent_node_id。
	*/
	const mainParent = input.parentId ?? input.linkFrom ?? null;
	db.insert(nodes).values({
		id,
		canvasId: input.canvasId,
		title: input.title,
		contentMd: input.contentMd,
		excerpt: input.excerpt,
		parentId: input.parentId ?? null,
		parentNodeId: mainParent,
		posX: input.pos?.x ?? 0,
		posY: input.pos?.y ?? 0,
		/**
		* 列仍写死 'text'：`nodes.kind` 是要删列的遗留字段，
		* 迁移 0010 已把历史值全部归一成 'text'，这里保持同一口径。
		*/
		kind: "text",
		status,
		style: input.style,
		tagsJson: JSON.stringify(input.tags),
		createdBy: input.createdBy,
		createdAt: ts,
		updatedAt: ts
	}).run();
	if (input.linkFrom) db.insert(edges).values({
		id: newEdgeId(),
		canvasId: input.canvasId,
		sourceId: input.linkFrom,
		targetId: id,
		kind: "link",
		relation: "derived",
		createdAt: ts
	}).run();
	/**
	* 建主根边。必须走 edges.create 的校验（唯一 / 防环），
	* 所以这里不直接 INSERT，而是复用服务层 —— 否则会绕过不变量。
	*/
	if (mainParent) await create$2({
		sourceId: mainParent,
		targetId: id,
		kind: "link",
		relation: "derived",
		role: "main"
	});
	await touch(input.canvasId);
	logEvent$1(input.canvasId, "node.create", { nodeId: id }, input.createdBy);
	return getOrThrow$1(id);
}
/**
* 写回节点。核心是乐观并发：
*   1. 先比对 expectedRevision（给出可读的错误）
*   2. 再用 `where revision = ?` 做条件更新（防止两条并发写都通过第 1 步）
*/
async function update$1(raw) {
	const input = updateNodeInput.parse(raw);
	const db = getDb();
	const current = await getOrThrow$1(input.nodeId);
	if (input.expectedRevision != null && current.revision !== input.expectedRevision) throw new CanvasError("REVISION_CONFLICT", "节点在你读取之后被修改过，请重新读取再写", {
		latestRevision: current.revision,
		latestContent: current.contentMd
	});
	const nextText = mergeContent(current.contentMd, input.contentMd, input.mode);
	const ts = nowIso();
	if (db.update(nodes).set({
		contentMd: nextText,
		title: input.title ?? current.title,
		revision: current.revision + 1,
		updatedAt: ts
	}).where(and(eq(nodes.id, input.nodeId), eq(nodes.revision, current.revision))).run().changes === 0) throw new CanvasError("REVISION_CONFLICT", "写入冲突，请重新读取后再写", {});
	await touch(current.canvasId);
	logEvent$1(current.canvasId, "node.update", {
		nodeId: current.id,
		mode: input.mode,
		length: input.contentMd.length
	}, "mcp");
	/**
	* 正文变了 → 下游的上下文全部过期。
	*
	* 为什么正文没变也要判一下：`mergeContent` 在 append 模式下即使内容相同也会
	* 加分隔符，所以"是否真的变了"要用合并结果比较，不能用入参比较。
	*/
	if (nextText !== current.contentMd) {
		markDescendantsStale(current.id);
		/**
		* **自己**也要标过期。
		*
		* 为什么：这个节点的会话在首次提问时把「这条链 + 它自己」注入进去了。
		* 之后用户改了正文，那个会话里的上下文就还是旧的那份 —— 模型会照着旧内容回答。
		* 而下游标过期管不到自己，所以这里补一刀。
		*
		* 只在**已经绑过会话**时标：没会话就没有旧上下文，标了反而多出一个黄条。
		*/
		if (current.sessionId) getDb().update(nodes).set({ contextStale: true }).where(eq(nodes.id, current.id)).run();
	}
	return getOrThrow$1(input.nodeId);
}
function clamp(value, min, max) {
	return Math.min(max, Math.max(min, Math.round(value)));
}
/**
* 拖完 / 拉伸完之后批量保存位置和尺寸。
*
* 为什么和 update() 分开：这是高频的用户手势，不走 revision 检查、也不发审计事件
* （否则每拖一下就往 events 里写一条，很快就会淹没有用的记录）。
* 尺寸在服务端再 clamp 一次，避免前端传上来一个离谱的值把界面搞坏。
*/
async function setGeometry(canvasId, items) {
	const parsed = geometryItems.parse(items);
	const db = getDb();
	for (const item of parsed) {
		const patch = {
			posX: Math.round(item.x),
			posY: Math.round(item.y)
		};
		if (typeof item.width === "number") patch.width = clamp(item.width, LIMITS.nodeWidthMin, LIMITS.nodeWidthMax);
		if (typeof item.height === "number") patch.height = clamp(item.height, LIMITS.nodeHeightMin, LIMITS.nodeHeightMax);
		db.update(nodes).set(patch).where(and(eq(nodes.id, item.id), eq(nodes.canvasId, canvasId))).run();
	}
	await touch(canvasId);
	return { saved: parsed.length };
}
/**
* 只改自由标签。
*
* 标签是用户自己的词汇（"假设"、"缺陷"、"待验证"都行），程序不解释含义，
* 只保证它能进胶囊、能被搜到。所以除了长度和条数上限，不做任何取值校验。
*/
async function setTags(raw) {
	const input = nodeTagsInput.parse(raw);
	const db = getDb();
	const row = db.select().from(nodes).where(eq(nodes.id, input.nodeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `节点不存在：${input.nodeId}`);
	db.update(nodes).set({
		tagsJson: JSON.stringify(input.tags),
		updatedAt: nowIso()
	}).where(eq(nodes.id, input.nodeId)).run();
	await touch(row.canvasId);
	logEvent$1(row.canvasId, "node.tags", {
		nodeId: input.nodeId,
		tags: input.tags
	});
	return getOrThrow$1(input.nodeId);
}
async function remove(nodeId) {
	const node = await getOrThrow$1(nodeId);
	const db = getDb();
	db.delete(edges).where(and(eq(edges.canvasId, node.canvasId), or(eq(edges.sourceId, nodeId), eq(edges.targetId, nodeId)))).run();
	db.delete(nodes).where(eq(nodes.id, nodeId)).run();
	await touch(node.canvasId);
	logEvent$1(node.canvasId, "node.delete", { nodeId });
}
async function listByCanvas(canvasId) {
	return getDb().select().from(nodes).where(eq(nodes.canvasId, canvasId)).orderBy(asc(nodes.createdAt)).all().map(rowToNode);
}
/**
* 只改状态，不碰正文。
*
* 为什么单独一个函数：标"已解决"不该让 revision 冲突 ——
* 用户点了下勾，不该把 Agent 正在写的那次写回顶掉。
*
* 顺便记 resolvedAt，用来回答"这个问题我挂了多久"。
*/
async function setStatus(raw) {
	const input = nodeStatusInput.parse(raw);
	const db = getDb();
	const row = db.select().from(nodes).where(eq(nodes.id, input.nodeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `节点不存在：${input.nodeId}`);
	const ts = nowIso();
	db.update(nodes).set({
		status: input.status,
		resolvedAt: input.status === "done" ? ts : null,
		updatedAt: ts
	}).where(eq(nodes.id, input.nodeId)).run();
	await touch(row.canvasId);
	logEvent$1(row.canvasId, "node.status", {
		nodeId: input.nodeId,
		status: input.status
	});
	return getOrThrow$1(input.nodeId);
}
/**
* 只改样式标签。
*
* 不复用 update()：那个要求带 contentMd，还会把 revision +1 ——
* 改个颜色不该被算成"内容变更"，否则 Agent 那边的乐观锁会莫名其妙冲突。
*/
async function setStyle(raw) {
	const input = nodeStyleInput.parse(raw);
	const db = getDb();
	const row = db.select().from(nodes).where(eq(nodes.id, input.nodeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `节点不存在：${input.nodeId}`);
	db.update(nodes).set({
		style: input.style,
		updatedAt: nowIso()
	}).where(eq(nodes.id, input.nodeId)).run();
	await touch(row.canvasId);
	logEvent$1(row.canvasId, "node.style", {
		nodeId: input.nodeId,
		style: input.style
	});
	return getOrThrow$1(input.nodeId);
}
/**
* 把节点绑定到某个 DSH 会话。
*
* 一个节点最多一个会话：上下文由"主根祖先链 + 自身"唯一决定，
* 同一节点并存多份上下文没有意义，只会让用户困惑"我上次是在哪个分支说的"。
*
* @param nodeId 节点
* @param sessionId DSH 会话 id
* @param inject 注入的"画布上下文"消息在 surface 上的 seq（可选，给将来的 replace 用）
*/
async function bindSession(nodeId, sessionId, inject) {
	const db = getDb();
	const row = db.select().from(nodes).where(eq(nodes.id, nodeId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	db.update(nodes).set({
		sessionId,
		contextStale: false,
		ctxInjectStartSeq: inject?.startSeq ?? null,
		ctxInjectEndSeq: inject?.endSeq ?? null,
		updatedAt: nowIso()
	}).where(eq(nodes.id, nodeId)).run();
	await touch(row.canvasId);
	logEvent$1(row.canvasId, "node.bindSession", {
		nodeId,
		sessionId
	});
	return getOrThrow$1(nodeId);
}
/** 只清过期标记（用户确认"我知道上下文变了，就这样继续"） */
async function clearStale(nodeId) {
	const db = getDb();
	if (!db.select().from(nodes).where(eq(nodes.id, nodeId)).get()) throw new CanvasError("NOT_FOUND", `节点不存在：${nodeId}`);
	db.update(nodes).set({ contextStale: false }).where(eq(nodes.id, nodeId)).run();
	return getOrThrow$1(nodeId);
}
/**
* 「最近动过什么」「还开着什么」「搜一下」—— 这三条原来在 insights 服务里，
* 但它们本质都是**节点查询**，归到 nodes 更合适（insights 已随 P4 裁剪删除）。
*
* 保留原返回形状（含 canvasName），调用方不用改。
*/
function briefRow(row) {
	return {
		id: row.id,
		canvasId: row.canvasId,
		canvasName: "",
		title: row.title,
		status: row.status,
		snippet: row.contentMd.replace(/\s+/g, " ").slice(0, 140),
		updatedAt: row.updatedAt
	};
}
/** 全文检索：标题、正文、摘录都搜。LIKE 在本地几千条数据上完全够用 */
async function search(raw) {
	const input = searchInput.parse(raw);
	const db = getDb();
	const needle = `%${input.query}%`;
	const conditions = [or(like(nodes.title, needle), like(nodes.contentMd, needle), like(nodes.excerpt, needle))];
	if (input.canvasId) conditions.push(eq(nodes.canvasId, input.canvasId));
	if (input.statuses?.length) conditions.push(inArray(nodes.status, input.statuses));
	if (input.projectId) {
		const ids = db.select({ id: canvases.id }).from(canvases).where(eq(canvases.projectId, input.projectId)).all().map((r) => r.id);
		if (ids.length === 0) return {
			query: input.query,
			count: 0,
			results: []
		};
		conditions.push(inArray(nodes.canvasId, ids));
	}
	const rows = db.select({
		node: nodes,
		canvasName: canvases.name
	}).from(nodes).innerJoin(canvases, eq(nodes.canvasId, canvases.id)).where(and(...conditions)).orderBy(desc(nodes.updatedAt)).limit(input.limit).all();
	return {
		query: input.query,
		count: rows.length,
		results: rows.map((r) => ({
			...briefRow(r.node),
			canvasName: r.canvasName
		}))
	};
}
/** 最近动过的节点（跨画布，按修改时间倒序） */
async function recent(opts = {}) {
	const db = getDb();
	const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
	const conditions = [eq(canvases.archived, false)];
	if (opts.projectId) conditions.push(eq(canvases.projectId, opts.projectId));
	const rows = db.select({
		node: nodes,
		canvasName: canvases.name
	}).from(nodes).innerJoin(canvases, eq(nodes.canvasId, canvases.id)).where(and(...conditions)).orderBy(desc(nodes.updatedAt)).limit(limit).all();
	return {
		count: rows.length,
		nodes: rows.map((r) => ({
			...briefRow(r.node),
			canvasName: r.canvasName
		}))
	};
}
/** 「还开着什么」：所有被标成 open/doing 的节点，跨画布 */
async function openItems(opts = {}) {
	const db = getDb();
	const conditions = [sql`${nodes.status} in ('open','doing')`, eq(canvases.archived, false)];
	if (opts.projectId) conditions.push(eq(canvases.projectId, opts.projectId));
	if (opts.canvasId) conditions.push(eq(nodes.canvasId, opts.canvasId));
	const rows = db.select({
		node: nodes,
		canvasName: canvases.name
	}).from(nodes).innerJoin(canvases, eq(nodes.canvasId, canvases.id)).where(and(...conditions)).orderBy(desc(nodes.updatedAt)).all();
	return {
		count: rows.length,
		nodes: rows.map((r) => ({
			...briefRow(r.node),
			canvasName: r.canvasName
		}))
	};
}
/** 卡片上回答预览的最大长度。和 dsh-synapse 一样：只存预览，正文留在会话日志里 */
const MAX_ANSWER_PREVIEW = 1200;
/**
* 把某个会话的最新回答记到**绑定它的节点**上，供画布卡片渲染。
*
* 为什么要落库而不是画布实时去读会话：画布每 2 秒轮询一次，如果每次都为
* 所有节点读一遍会话日志，CPU 会被吃满（这是 dsh-synapse 踩过的坑：
* 它在工作区文件里存全文，把一个工作区撑到几 MB 并卡死画布）。
*
* 调用方只有 DSH 画布插件的桥：`session/event` 里 assistant/message 落地时。
* 找不到绑定节点就静默返回 —— 会话可能来自画布之外的对话。
*
* @param sessionId 会话 id
* @param md 回答正文（Markdown）
* @param turnCount 该会话已完成的轮数
*/
async function recordAnswer(sessionId, md, turnCount) {
	const db = getDb();
	const rows = db.select().from(nodes).where(eq(nodes.sessionId, sessionId)).all();
	if (rows.length === 0) return { updated: 0 };
	const trimmed = md.trim();
	const preview = trimmed.length > 1200 ? `${trimmed.slice(0, MAX_ANSWER_PREVIEW)}\n\n…（已截断，完整回答见详情）` : trimmed;
	const ts = nowIso();
	for (const row of rows) {
		db.update(nodes).set({
			lastAnswerMd: preview,
			lastAnswerAt: ts,
			turnCount
		}).where(eq(nodes.id, row.id)).run();
		await touch(row.canvasId);
	}
	return { updated: rows.length };
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/services/projects.js
/**
* 项目 = 一个长期任务（一门课 / 一个比赛 / 一个季度的工作）。
*
* 刻意**极轻**：只有名字、描述、起止时间。
* 不做进度条、不做甘特图、不做文件夹树 —— 那是项目管理软件的事，
* 这里只是给多张画布一个共同的归属。
*/
function logEvent(projectId, action, payload, actor = "human") {
	getDb().insert(events).values({
		id: newEventId(),
		canvasId: null,
		actor,
		action,
		payloadJson: JSON.stringify({
			projectId,
			...payload ?? {}
		}),
		createdAt: nowIso()
	}).run();
}
function rowToProject(row) {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		template: row.template,
		startedAt: row.startedAt,
		endedAt: row.endedAt,
		archived: row.archived,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt
	};
}
async function list(opts = {}) {
	const db = getDb();
	const rows = db.select().from(projects).orderBy(desc(projects.updatedAt)).all();
	const filtered = opts.includeArchived ? rows : rows.filter((r) => !r.archived);
	const canvasCounts = new Map(db.select({
		projectId: canvases.projectId,
		n: sql`count(*)`
	}).from(canvases).groupBy(canvases.projectId).all().filter((r) => r.projectId != null).map((r) => [r.projectId, Number(r.n)]));
	const openCounts = new Map(db.select({
		projectId: canvases.projectId,
		n: sql`count(*)`
	}).from(nodes).innerJoin(canvases, eq(nodes.canvasId, canvases.id)).where(sql`${nodes.status} in ('open','doing')`).groupBy(canvases.projectId).all().filter((r) => r.projectId != null).map((r) => [r.projectId, Number(r.n)]));
	return filtered.map((row) => ({
		...rowToProject(row),
		canvasCount: canvasCounts.get(row.id) ?? 0,
		openCount: openCounts.get(row.id) ?? 0
	}));
}
async function getOrThrow(projectId) {
	const row = getDb().select().from(projects).where(eq(projects.id, projectId)).get();
	if (!row) throw new CanvasError("NOT_FOUND", `项目不存在：${projectId}`);
	return rowToProject(row);
}
/** 项目详情：带上它下面所有画布（不含已归档的） */
async function getDetail(projectId) {
	const db = getDb();
	const project = await getOrThrow(projectId);
	const rows = db.select().from(canvases).where(eq(canvases.projectId, projectId)).orderBy(desc(canvases.lastActivityAt)).all();
	return {
		...project,
		canvases: rows.filter((r) => !r.archived).map((r) => ({
			id: r.id,
			name: r.name,
			lastActivityAt: r.lastActivityAt,
			updatedAt: r.updatedAt
		}))
	};
}
async function create(raw) {
	const input = createProjectInput.parse(raw);
	const db = getDb();
	const id = newProjectId();
	const ts = nowIso();
	db.insert(projects).values({
		id,
		name: input.name,
		description: input.description ?? null,
		template: input.template,
		startedAt: input.startedAt ?? ts,
		endedAt: input.endedAt ?? null,
		createdAt: ts,
		updatedAt: ts
	}).run();
	const created = [];
	logEvent(id, "project.create", {
		name: input.name,
		canvasCount: created.length
	});
	return {
		...await getOrThrow(id),
		canvasIds: created
	};
}
async function update(raw) {
	const input = updateProjectInput.parse(raw);
	const db = getDb();
	await getOrThrow(input.projectId);
	const patch = { updatedAt: nowIso() };
	if (input.name !== void 0) patch.name = input.name;
	if (input.description !== void 0) patch.description = input.description ?? null;
	if (input.startedAt !== void 0) patch.startedAt = input.startedAt ?? null;
	if (input.endedAt !== void 0) patch.endedAt = input.endedAt ?? null;
	if (input.archived !== void 0) patch.archived = input.archived;
	db.update(projects).set(patch).where(eq(projects.id, input.projectId)).run();
	logEvent(input.projectId, "project.update", { fields: Object.keys(patch) });
	return getOrThrow(input.projectId);
}
/**
* 删掉项目（**画布和节点不动**）。
*
* ⚠️ `canvases.project_id` 故意没建外键（SQLite 给已有列加外键要重建整张表，
* 而这一层只是分组，不值当）。所以删除前必须手写一遍"解绑"，
* 否则那些画布会指向一个不存在的项目 —— 在按项目分组的界面里会直接消失。
*/
async function purge(projectId) {
	const db = getDb();
	await getOrThrow(projectId);
	const detached = db.update(canvases).set({ projectId: null }).where(eq(canvases.projectId, projectId)).run();
	db.delete(projects).where(eq(projects.id, projectId)).run();
	logEvent(projectId, "project.purge", { detachedCanvases: detached.changes });
	return {
		purged: projectId,
		detachedCanvases: detached.changes
	};
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/db/migrate.js
/**
* 跑 drizzle-kit 生成的迁移。
*
* ⚠️ 只在 `canvas serve` / `pnpm migrate` 里调用。
*    不要放进 apps/mcp —— WorkBuddy 会频繁重启那个进程，每次都 migrate 既慢又有锁风险。
*
* ── 对话树改造为什么把迁移拆成两段 ──
*
* 0008 给 edges 加 role（默认 'branch'）、给 nodes 加 parent_node_id；
* 0009 建"主根入边唯一"的部分索引。中间必须回填一次数据，否则：
*
*   - 不回填：所有边都是 branch → 老画布退化成"每个节点都是根"，上下文全丢；
*   - 先建索引再回填：老库里存在"同一 target 两条入边"的数据，建索引直接失败。
*
* 所以顺序固定为 **0008 → backfill → 0009**，由这里编排（而不是让人记住）。
* 回填是幂等的，已升级的库再跑一次是空操作。
*/
/**
* @param folder 迁移目录。**默认**按本模块位置推（`dist/db` → 上两级），
*   在仓库里跑没问题；但整个包被**打包进宿主插件**之后，模块位置变成插件的
*   `lib/`，再推两级会指到不存在的目录。所以打包成独立插件时必须显式传
*   （见 DSH 侧 `packages/extensions/canvas/src/index.ts`）。
*/
function runMigrations(folder) {
	const here = import.meta.dirname;
	if (!folder && !here) throw new Error("runMigrations 在打包环境下必须显式传迁移目录（import.meta.dirname 不可用）。");
	const migrationsFolder = folder ?? path.resolve(here, "../../migrations");
	applyUpTo(migrationsFolder, "0008_dialogue_tree");
	backfillDialogueTree();
	applyFrom(migrationsFolder, "0009_main_edge_unique");
	repairDanglingReferences();
}
/**
* 清理分区（zones）功能移除后留下的悬空引用。
*
* 为什么需要：分区在旧版里可以当连线的端点，回填时那条 `分区 → 节点` 的边
* 被升成了主根，于是 `nodes.parent_node_id` 指向了一个**不在 nodes 表里**的 id。
* 后果是链路在那里断掉（不会崩，但这个节点白白丢掉了上下文），
* 而且 `contextPath` 拿到的父 id 永远查不到。
*
* 两个修法都很保守：
*   - 端点不是节点的边**删掉** —— 分区没了，这种边已无意义；
*   - `parent_node_id` 指向不存在节点时**置空** —— 该节点退回根节点，
*     这是它当前唯一诚实的解释（它真的没有上游节点了）。
*
* 幂等：两条语句都是"只处理坏的"，重复跑改动数为 0。
*/
function repairDanglingReferences() {
	const sqlite = getRawDb();
	return sqlite.transaction(() => {
		return {
			edges: sqlite.prepare(`DELETE FROM edges
          WHERE NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = edges.source_id)
             OR NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = edges.target_id)`).run().changes,
			parents: sqlite.prepare(`UPDATE nodes SET parent_node_id = NULL
          WHERE parent_node_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM nodes p WHERE p.id = nodes.parent_node_id)`).run().changes
		};
	})();
}
function readJournal(folder) {
	return JSON.parse(fs.readFileSync(path.join(folder, "meta/_journal.json"), "utf8"));
}
/**
* 只跑 journal 里的一段。
*
* drizzle 的 migrator 严格按 _journal.json 列出的条目执行，
* 所以"在临时目录截断 journal"是最轻量的分段办法 —— 不必碰 drizzle 内部。
* 临时目录跑完即删，不污染 migrations/。
*/
function runSlice(folder, entries) {
	if (entries.length === 0) return;
	const tmp = path.join(folder, ".slice-tmp");
	fs.rmSync(tmp, {
		recursive: true,
		force: true
	});
	fs.mkdirSync(path.join(tmp, "meta"), { recursive: true });
	for (const e of entries) {
		const src = path.join(folder, `${e.tag}.sql`);
		if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, `${e.tag}.sql`));
	}
	const journal = readJournal(folder);
	fs.writeFileSync(path.join(tmp, "meta/_journal.json"), JSON.stringify({
		...journal,
		entries
	}, null, 2));
	try {
		migrate(getDb(), { migrationsFolder: tmp });
	} finally {
		fs.rmSync(tmp, {
			recursive: true,
			force: true
		});
	}
}
function applyUpTo(folder, tag) {
	const journal = readJournal(folder);
	const cut = journal.entries.findIndex((e) => e.tag === tag);
	if (cut < 0) return;
	runSlice(folder, journal.entries.slice(0, cut + 1));
}
function applyFrom(folder, tag) {
	const journal = readJournal(folder);
	const start = journal.entries.findIndex((e) => e.tag === tag);
	if (start < 0) return;
	runSlice(folder, journal.entries.slice(start));
}
/**
* 对话树回填：把老画布的连线升成主根，并同步 nodes.parent_node_id。
*
* 规则（确定性、可重跑）：
*   1. 每个 target 的入边按 (created_at, id) 排序，第一条升主根、其余留副根
*      → 每个 target 恰好 0 或 1 条主根，满足 0009 的唯一索引
*   2. 升主根会成环的，整体保持副根（宁可不连，不可成环）
*   3. 已有 role='main' 的库直接跳过（幂等）
*
* 导出是为了能对已有库单独重跑（scripts/backfill-dialogue-tree.mjs）。
*/
function backfillDialogueTree() {
	const sqlite = getRawDb();
	if (sqlite.prepare("SELECT COUNT(*) c FROM edges WHERE role = 'main'").get().c > 0) return;
	const rows = sqlite.prepare(`SELECT id, source_id, target_id, created_at
         FROM edges ORDER BY target_id, created_at, id`).all();
	if (rows.length === 0) return;
	const adj = /* @__PURE__ */ new Map();
	function reaches(start, goal) {
		const stack = [start];
		const seen = /* @__PURE__ */ new Set();
		while (stack.length) {
			const cur = stack.pop();
			if (cur === goal) return true;
			if (seen.has(cur)) continue;
			seen.add(cur);
			if (seen.size > 1e4) return true;
			for (const nx of adj.get(cur) ?? []) stack.push(nx);
		}
		return false;
	}
	const firstPerTarget = /* @__PURE__ */ new Map();
	for (const r of rows) if (!firstPerTarget.has(r.target_id)) firstPerTarget.set(r.target_id, r);
	const promote = [];
	for (const [target, edge] of firstPerTarget) {
		if (reaches(target, edge.source_id)) continue;
		promote.push(edge);
		if (!adj.has(edge.source_id)) adj.set(edge.source_id, []);
		adj.get(edge.source_id).push(target);
	}
	sqlite.transaction(() => {
		const setRole = sqlite.prepare("UPDATE edges SET role = 'main' WHERE id = ?");
		for (const e of promote) setRole.run(e.id);
		sqlite.prepare(`UPDATE nodes SET parent_node_id = (
           SELECT e.source_id FROM edges e
            WHERE e.target_id = nodes.id AND e.role = 'main' LIMIT 1)`).run();
	})();
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/docx.js
/**
* 从 .docx 里抽出纯文本，不需要任何第三方库。
*
* 原理：.docx 就是一个 zip，正文在 `word/document.xml`。
* 我们只需要读 zip 的中央目录、把其中一个条目 inflateRaw 出来，
* 再从 XML 里把 `<w:t>` 的文字捞出来 —— 几十行就够，比引一个解析库划算。
*
* 限制：只取纯文本，不保留样式/表格/图片。用于"预览一下里面写了什么"足够。
*/
const EOCD_SIG = 101010256;
const CENTRAL_SIG = 33639248;
const LOCAL_SIG = 67324752;
function findEocd(buffer) {
	const earliest = Math.max(0, buffer.length - 65535 - 22);
	for (let offset = buffer.length - 22; offset >= earliest; offset -= 1) if (buffer.readUInt32LE(offset) === EOCD_SIG) return offset;
	return -1;
}
function readZipEntry(buffer, target) {
	const eocd = findEocd(buffer);
	if (eocd < 0) return null;
	const entryCount = buffer.readUInt16LE(eocd + 10);
	let cursor = buffer.readUInt32LE(eocd + 16);
	for (let i = 0; i < entryCount; i += 1) {
		if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_SIG) return null;
		const method = buffer.readUInt16LE(cursor + 10);
		const compressedSize = buffer.readUInt32LE(cursor + 20);
		const nameLength = buffer.readUInt16LE(cursor + 28);
		const extraLength = buffer.readUInt16LE(cursor + 30);
		const commentLength = buffer.readUInt16LE(cursor + 32);
		const localOffset = buffer.readUInt32LE(cursor + 42);
		if (buffer.toString("utf8", cursor + 46, cursor + 46 + nameLength) === target) {
			if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIG) return null;
			const localNameLength = buffer.readUInt16LE(localOffset + 26);
			const localExtraLength = buffer.readUInt16LE(localOffset + 28);
			const dataStart = localOffset + 30 + localNameLength + localExtraLength;
			const raw = buffer.subarray(dataStart, dataStart + compressedSize);
			return method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
		}
		cursor += 46 + nameLength + extraLength + commentLength;
	}
	return null;
}
function xmlToText(xml) {
	return (xml.includes("<w:body>") ? xml.split("<w:body>")[1] : xml).replace(/<\/w:p>/g, "\n").replace(/<w:tab\s*\/>/g, "	").replace(/<w:br\s*\/>/g, "\n").replace(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g, "$1").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function extractDocxText(buffer) {
	const entry = readZipEntry(buffer, "word/document.xml");
	if (!entry) throw new Error("不是有效的 .docx（没找到 word/document.xml）");
	return xmlToText(entry.toString("utf8"));
}
//#endregion
//#region E:/UIc/sprab/canvas-product/packages/core/dist/api.js
/**
* 把某个画布读成画布页需要的形状。
*
* 画布页初始加载和 `/digest` 轮询共用这一份，避免两处各写一遍映射。
*/
async function loadBoardSnapshot(canvasId) {
	const canvas = await getOrThrow$3(canvasId);
	const nodes = await listByCanvas(canvasId);
	const edges = await listByCanvas$1(canvasId);
	const files = await listForCanvas(canvasId);
	const byNode = /* @__PURE__ */ new Map();
	for (const file of files) {
		const list = byNode.get(file.nodeId) ?? [];
		list.push({
			id: file.id,
			name: file.name,
			mimeType: file.mimeType,
			size: file.size,
			url: `/api/attachments/${file.id}`
		});
		byNode.set(file.nodeId, list);
	}
	return {
		id: canvas.id,
		name: canvas.name,
		updatedAt: canvas.updatedAt,
		nodes: nodes.map((n) => ({
			id: n.id,
			title: n.title,
			contentMd: n.contentMd,
			pos: n.pos,
			width: n.width,
			height: n.height,
			status: n.status,
			style: n.style,
			tags: n.tags,
			revision: n.revision,
			createdBy: n.createdBy,
			parentNodeId: n.parentNodeId,
			instructionPath: n.instructionPath,
			attachments: byNode.get(n.id) ?? [],
			lastAnswerMd: n.lastAnswerMd,
			lastAnswerAt: n.lastAnswerAt,
			turnCount: n.turnCount
		})),
		edges: edges.map((e) => ({
			id: e.id,
			sourceId: e.sourceId,
			targetId: e.targetId,
			label: e.label,
			kind: e.kind,
			relation: e.relation,
			role: e.role === "main" ? "main" : "branch"
		}))
	};
}
/**
* 外壳侧栏要的数据：项目 → 画布 的两层树。
*
* 列表页和画布页都要它，抽一份共用，避免两处各拼一遍分组逻辑。
*/
async function loadNav() {
	const [projects, canvases] = await Promise.all([list({ includeArchived: false }), list$1({ includeArchived: false })]);
	const known = new Set(projects.map((p) => p.id));
	const groups = projects.map((p) => ({
		id: p.id,
		name: p.name,
		openCount: p.openCount,
		canvases: []
	}));
	const byId = new Map(groups.map((g) => [g.id, g]));
	const loose = [];
	for (const canvas of canvases) {
		const item = {
			id: canvas.id,
			name: canvas.name,
			openCount: canvas.openCount
		};
		const group = canvas.projectId ? byId.get(canvas.projectId) : void 0;
		if (canvas.projectId && known.has(canvas.projectId) && group) group.canvases.push(item);
		else loose.push(item);
	}
	return {
		projects: groups.filter((g) => g.canvases.length > 0),
		loose,
		openTotal: canvases.reduce((sum, c) => sum + c.openCount, 0)
	};
}
function jsonOk(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "content-type": "application/json; charset=utf-8" }
	});
}
function jsonError(err) {
	if (err instanceof CanvasError) return jsonOk({
		error: err.code,
		message: err.message,
		details: err.details
	}, statusOf(err.code));
	const maybeZod = err;
	if (maybeZod?.issues) return jsonOk({
		error: "INVALID_INPUT",
		message: "参数不合法",
		details: maybeZod.issues
	}, 400);
	return jsonOk({
		error: "INTERNAL",
		message: err instanceof Error ? err.message : String(err)
	}, 500);
}
async function readJson(req) {
	try {
		const body = await req.json();
		return typeof body === "object" && body !== null ? body : {};
	} catch {
		return {};
	}
}
const TEXT_EXT = new Set([
	"md",
	"markdown",
	"txt",
	"csv"
]);
const MAX_TEXT_CHARS = 2e5;
/**
* 造一个 `Request → Response` 的处理函数。
*
* 路径按 `/api/...` 的相对段匹配；不匹配返回 404（而不是抛），
* 这样宿主的其他路由（静态文件、SSE 健康检查）可以和它共存。
*/
function createCanvasApi(options) {
	const { conversation } = options;
	return async function handleApi(req) {
		const url = new URL(req.url);
		const seg = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
		const method = req.method.toUpperCase();
		try {
			/**
			* 节点规范库（NODE.md）。
			*
			*   GET  /api/instructions            列出 instructions/ 下的 .md
			*   GET  /api/instructions/read?name= 读一个规范的正文
			*   POST /api/instructions            {name, content, overwrite} 新建/导入
			*/
			if (seg[0] === "instructions" && seg.length === 1) {
				if (method === "GET") return jsonOk({
					dir: instructionsDir(),
					items: listInstructionFiles()
				});
				if (method === "POST") {
					const body = await readJson(req);
					const saved = saveInstructionFile({
						name: body.name,
						content: body.content,
						overwrite: body.overwrite === true
					});
					return jsonOk(saved, 201);
				}
			}
			if (seg[0] === "instructions" && seg[1] === "read" && seg.length === 2 && method === "GET") {
				const name = normalizeInstructionName(url.searchParams.get("name"));
				if (!name) return jsonOk({
					error: "INVALID_INPUT",
					message: "缺少 name"
				}, 400);
				const content = readInstructionContent(name);
				const stat = statSync(instructionFilePath(name));
				return jsonOk({
					name,
					title: instructionTitleOf(name, content),
					content,
					chars: content.length,
					size: stat.size,
					updatedAt: stat.mtime.toISOString(),
					builtin: name.toLowerCase() === "tutor.md",
					dir: instructionsDir()
				});
			}
			if (seg[0] === "canvases" && seg.length === 1) {
				if (method === "GET") return jsonOk(await list$1({ includeArchived: true }));
				if (method === "POST") return jsonOk(await create$4(await readJson(req)), 201);
			}
			if (seg[0] === "canvases" && seg.length === 2) {
				const id = seg[1];
				if (method === "GET") return jsonOk(await getOrThrow$3(id));
				if (method === "PATCH") return jsonOk(await update$2({
					...await readJson(req),
					canvasId: id
				}));
				if (method === "DELETE") {
					if (url.searchParams.get("hard") === "1") return jsonOk(await purge$1(id));
					return jsonOk(await update$2({
						canvasId: id,
						archived: true
					}));
				}
			}
			if (seg[0] === "canvases" && seg[2] === "digest" && seg.length === 3 && method === "GET") return jsonOk(await loadBoardSnapshot(seg[1]));
			if (seg[0] === "edges" && seg.length === 1) {
				if (method === "POST") return jsonOk(await create$2(await readJson(req)), 201);
				if (method === "DELETE") {
					const body = await readJson(req);
					const id = typeof body.id === "string" ? body.id : "";
					if (!id) return jsonOk({
						error: "INVALID_INPUT",
						message: "缺少 id"
					}, 400);
					return jsonOk(await remove$1(id));
				}
			}
			if (seg[0] === "edges" && seg.length === 2) {
				const id = seg[1];
				if (method === "PATCH") {
					const body = await readJson(req);
					if (typeof body.role === "string") return jsonOk(await setRole({
						edgeId: id,
						role: body.role
					}));
					return jsonOk(await updateRelation(id, typeof body.relation === "string" ? body.relation : ""));
				}
				if (method === "DELETE") return jsonOk(await remove$1(id));
			}
			if (seg[0] === "nodes" && seg.length === 1 && method === "POST") return jsonOk(await create$1({
				...await readJson(req),
				createdBy: "human"
			}), 201);
			if (seg[0] === "nodes" && seg[1] === "geometry" && method === "POST") {
				const body = await readJson(req);
				const canvasId = typeof body.canvasId === "string" ? body.canvasId : "";
				if (!canvasId) return jsonOk({
					error: "INVALID_INPUT",
					message: "缺少 canvasId"
				}, 400);
				return jsonOk(await setGeometry(canvasId, body.items ?? []));
			}
			if (seg[0] === "nodes" && seg[1] === "search" && method === "GET") {
				const q = (url.searchParams.get("q") ?? "").trim();
				if (!q) return jsonOk({
					query: "",
					count: 0,
					results: []
				});
				const rawLimit = url.searchParams.get("limit");
				const limit = rawLimit && Number.isFinite(Number(rawLimit)) ? Number(rawLimit) : 20;
				return jsonOk(await search({
					query: q,
					canvasId: url.searchParams.get("canvasId") ?? void 0,
					projectId: url.searchParams.get("projectId") ?? void 0,
					limit
				}));
			}
			if (seg[0] === "nodes" && seg.length >= 2) {
				const id = seg[1];
				if (seg.length === 2) {
					if (method === "PATCH") return jsonOk(await update$1({
						...await readJson(req),
						nodeId: id
					}));
					if (method === "DELETE") {
						await remove(id);
						return jsonOk({ deleted: id });
					}
				}
				if (seg[2] === "status" && seg.length === 3 && method === "POST") return jsonOk(await setStatus({
					nodeId: id,
					status: (await readJson(req)).status
				}));
				if (seg[2] === "style" && seg.length === 3 && method === "PATCH") return jsonOk(await setStyle({
					...await readJson(req),
					nodeId: id
				}));
				if (seg[2] === "tags" && seg.length === 3 && method === "PATCH") {
					const body = await readJson(req);
					return jsonOk(await setTags({
						nodeId: id,
						tags: Array.isArray(body.tags) ? body.tags : []
					}));
				}
				if (seg[2] === "context" && seg.length === 3 && method === "GET") return handleContext(id, url);
				if (seg[2] === "instruction" && seg.length === 3) {
					if (method === "GET") return jsonOk(await instructionInfoForNode(id));
					if (method === "POST" || method === "PATCH") {
						const body = await readJson(req);
						return jsonOk(await setNodeInstruction(id, body.name ?? null));
					}
				}
				if (seg[2] === "attachments" && seg.length === 3) {
					if (method === "POST") return handleUpload(req, id);
					if (method === "DELETE") {
						const body = await readJson(req);
						const attachmentId = typeof body.attachmentId === "string" ? body.attachmentId : "";
						if (!attachmentId) return jsonOk({
							error: "INVALID_INPUT",
							message: "缺少 attachmentId"
						}, 400);
						return jsonOk(await remove$2(attachmentId));
					}
				}
				if (seg[2] === "conversation") {
					if (seg[3] === "stream" && method === "GET") return conversation.stream(id, req.signal);
					if (seg.length === 3 && method === "GET") return jsonOk(await conversation.snapshot(id));
					if (seg.length === 3 && method === "POST") {
						const body = await readJson(req);
						const action = typeof body.action === "string" ? body.action : "";
						if (action === "open") return jsonOk(await conversation.open(id, body.forceNew === true));
						if (action === "ask") {
							const question = typeof body.question === "string" ? body.question.trim() : "";
							if (!question) return jsonOk({
								error: "INVALID_INPUT",
								message: "问题不能为空"
							}, 400);
							return jsonOk(await conversation.ask(id, question, body.rebuild === true));
						}
						if (action === "ackStale") return jsonOk(await conversation.ackStale(id));
						return jsonOk({
							error: "INVALID_INPUT",
							message: `未知 action：${action || "(空)"}`
						}, 400);
					}
				}
			}
			if (seg[0] === "attachments" && seg.length >= 2) {
				const id = seg[1];
				if (seg.length === 2 && method === "GET") return handleAttachmentBytes(id);
				if (seg[2] === "text" && seg.length === 3 && method === "GET") return handleAttachmentText(id);
			}
			/**
			* 列表页的两个数据源。
			*
			* 原来由 server component 直接调 services；静态导出后页面拿不到服务端，
			* 只能走 HTTP。只读聚合，没有副作用。
			*/
			if (seg[0] === "feed" && seg.length === 1 && method === "GET") {
				const view = url.searchParams.get("view");
				if (view === "open") return jsonOk(await openItems({}));
				if (view === "recent") return jsonOk(await recent({ limit: 30 }));
				return jsonOk(null);
			}
			if (seg[0] === "nav" && seg.length === 1 && method === "GET") return jsonOk(await loadNav());
			if (seg[0] === "projects" && seg.length === 1) {
				if (method === "GET") return jsonOk(await list({ includeArchived: url.searchParams.get("archived") === "1" }));
				if (method === "POST") return jsonOk(await create(await readJson(req)), 201);
			}
			if (seg[0] === "projects" && seg.length === 2) {
				const id = seg[1];
				if (method === "GET") return jsonOk(await getDetail(id));
				if (method === "PATCH") return jsonOk(await update({
					...await readJson(req),
					projectId: id
				}));
				if (method === "DELETE") {
					if (url.searchParams.get("hard") === "1") return jsonOk(await purge(id));
					return jsonOk(await update({
						projectId: id,
						archived: true
					}));
				}
			}
			return jsonOk({
				error: "NOT_FOUND",
				message: `未知接口：${method} ${url.pathname}`
			}, 404);
		} catch (err) {
			return jsonError(err);
		}
	};
}
/** 某节点的对话上下文（只走主根；graph 模式仅用于概览/导出） */
async function handleContext(id, url) {
	const mode = url.searchParams.get("mode") ?? "main";
	const withRendered = url.searchParams.get("rendered") === "1";
	const rawDepth = url.searchParams.get("depth");
	const depth = rawDepth && Number.isFinite(Number(rawDepth)) ? Number(rawDepth) : 8;
	if (mode === "graph") {
		const nodes = await collectUpstream(id, depth);
		return jsonOk({
			nodeId: id,
			mode: "graph",
			count: nodes.length,
			warning: "graph 模式是图遍历，含兄弟分支，不可用作对话上下文",
			nodes
		});
	}
	const chain = await contextPath(id);
	const node = await getOrThrow$1(id);
	return jsonOk({
		nodeId: id,
		mode: "main",
		count: chain.length,
		contextStale: node.contextStale,
		sessionId: node.sessionId,
		/** 链上节点的精简视图（根 → 当前） */
		chain: chain.map((n) => ({
			id: n.id,
			title: n.title,
			chars: n.contentMd.length,
			files: n.files ?? []
		})),
		...withRendered ? { rendered: wrapInjection(renderContext(chain), "") } : {}
	});
}
/** 附件原始字节：图片 inline 显示，PDF/PPT 也 inline（浏览器愿意预览就预览） */
async function handleAttachmentBytes(id) {
	const { row, bytes } = await readBytes(id);
	return new Response(new Uint8Array(bytes), { headers: {
		"content-type": row.mimeType || "application/octet-stream",
		"content-length": String(bytes.byteLength),
		"content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.name)}`,
		"cache-control": "private, max-age=60"
	} });
}
/**
* 把附件当文本读出来，给预览面板用。
*
* md / txt / csv 直接 UTF-8 解码；docx 自己解 zip 抽正文；
* 其它（PDF / 图片 / 老 .doc）走不了这条路 —— PDF 由浏览器原生渲染。
*/
async function handleAttachmentText(id) {
	const { row, bytes } = await readBytes(id);
	const ext = (row.name.split(".").pop() ?? "").toLowerCase();
	let text;
	if (TEXT_EXT.has(ext)) text = bytes.toString("utf8");
	else if (ext === "docx") text = extractDocxText(bytes);
	else return jsonOk({
		error: "UNSUPPORTED",
		message: `${ext ? "." + ext : "该类型"} 不能当文本读取。PDF 和图片请用预览面板直接查看。`
	}, 415);
	const truncated = text.length > MAX_TEXT_CHARS;
	return jsonOk({
		name: row.name,
		mimeType: row.mimeType,
		size: row.size,
		truncated,
		text: truncated ? text.slice(0, MAX_TEXT_CHARS) : text
	});
}
/**
* 上传附件（multipart/form-data，字段名 file）。
*
* 用 FormData 而不是 base64 JSON：大文件不必先编码成字符串，内存和带宽都省一半。
* 画布不解析这些文件，只原样存下来。
*/
async function handleUpload(req, nodeId) {
	const file = (await req.formData()).get("file");
	if (!(file instanceof File)) return jsonOk({
		error: "INVALID_INPUT",
		message: "缺少 file 字段"
	}, 400);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const row = await create$3({
		nodeId,
		name: file.name,
		mimeType: file.type,
		bytes
	});
	return jsonOk({
		id: row.id,
		name: row.name,
		mimeType: row.mimeType,
		size: row.size,
		url: `/api/attachments/${row.id}`
	}, 201);
}
//#endregion
//#region lib/types/conversation.js
/**
* 画布节点 ⇄ DSH 会话 的绑定 —— 对话树 P3。
*
* 设计见 `E:\UIc\CANVAS-DIALOGUE-TREE-DESIGN.md` §6。一句话：
*
*   一个节点 = 一个会话 = 一段连续上下文
*   节点的上下文 = 主根祖先链 + 自身（**绝不含**后代 / 兄弟 / 副根）
*
* ── 三条硬约束（都是踩过坑才写下来的）──
*
* 1. **不要用 `ctx.sessions.create()` 旁路建会话**。那条路只造出一个没有 Agent 的
*    会话，后续发消息会拿到"会话存在但没有驱动器"的怪状态。一律走
*    `ctx.sessionController.create/fork` —— 它负责 Agent preset 组合、模型选择
*    安装，以及在 `session/created` 之前把 Agent 发布出来。
*
* 2. **fork 边界取最后一个 `turn/end`**。`sessionController.fork` 在不传 `atSeq`
*    时就是"最近的完整轮次前缀"，所以这里不自己算 seq（自己算必然写错一次）。
*
* 3. **上下文只在开会话时写一次**。DSH 的会话是仅追加日志，每轮重新注入会
*    污染历史、推高压缩成本，而且历史一旦进日志就不可回收（设计文档 §6.1 的
*    方案 A/B/C 对比）。fork 天然继承父上下文，父子关系即主根关系。
*
* ── 为什么这里用 `prompt` 而不是 `agent.inject` ──
*
* `inject` 只把消息排进下一个 pre-step，且**不唤醒驱动器**；它的待处理队列是
* 内存态，进程重启就丢。而"画布上下文"本质是这段对话的第一条消息，用 `prompt`
* 写进日志既可回放、又不会每轮重复付费。代价是它会立刻触发一轮模型响应 ——
* 这正是 `canvas_ask_node` 想要的行为；只想开会话、先不说话，用
* `canvas_open_conversation`（不写任何消息）。
*
* ── 为什么这些接口是本地声明而不是 import ──
*
* 插件只 peer 声明了 cordis / dsh-tools，`@deepseek-ai/dsh-session` 与
* `dsh-llm` 没有链接进这个包的 node_modules，直接 import 会在运行时解析失败。
* 这些接口是**契约描述**：写清我们实际用到的那几个方法，比引一大包类型更可控。
*/
function toJson(value) {
	return JSON.parse(JSON.stringify(value));
}
function host(ctx) {
	return ctx;
}
/**
* 确保某个会话在内存里活着；不活就唤醒它。
*
* ── 为什么必须这么干 ──
*
* DSH 重启后，之前开的会话都是**冷**的：`ctx.agents.get(sessionId)` 拿不到东西。
* 但会话日志是持久化的 —— `sessionController.resolveAgent()` 会按需把会话
* 重新载入并发布一个 Agent（`ensureSession` → resume）。
*
* 不唤醒会有两个可见 bug：
*   1. 画布面板打开"详情"时读不到历史消息（以为没聊过）；
*   2. 子节点 fork 时发现"父会话不在了"，退化成新建会话 ——
*      于是子节点完全不知道父节点聊了什么。
*
* @returns 是否可用
*/
async function ensureLive(ctx, sessionId) {
	const h = host(ctx);
	if (h.agents.get(sessionId) !== void 0) return true;
	try {
		const resolved = await h.sessionController.resolveAgent(sessionId);
		return resolved.agent !== void 0 && resolved.agent !== null;
	} catch {
		return false;
	}
}
/** 链上节点的精简描述（给工具输出用，不带正文） */
function summarizeChain(chain) {
	return chain.map((n, i) => ({
		index: i + 1,
		nodeId: n.id,
		title: n.title,
		chars: n.contentMd.length,
		files: n.files?.length ?? 0,
		isCurrent: i === chain.length - 1
	}));
}
/**
* 新会话该落在哪里。
*
* 以前传的是 `cwd: process.cwd()`，而插件进程的 cwd 是 profile 目录
* （`~/.dsh/profiles/desktop`），于是画布建的会话全部落在任何工作区之外 ——
* DSH 侧栏里看不到它们，也就无法"切过去接着聊"。
*
* 现在优先挂到用户的默认工作区（`workspaceRegistry` 首次使用时记录的那个），
* 只有取不到工作区时才退回原来的行为，保证不会因此建不出会话。
*
* `create` 明确禁止同时传 workspaceId 与 cwd，所以两者只能给一个。
*
* @returns `{ workspaceId }` 或 `{ cwd }`
*/
function sessionLocation(h) {
	try {
		const registry = h.workspaceRegistry;
		if (registry === void 0) return { cwd: process.cwd() };
		const preferred = registry.state?.defaultWorkspaceId;
		if (preferred !== void 0 && registry.get(preferred) !== void 0) return { workspaceId: preferred };
		const [first] = registry.list();
		if (first !== void 0) return { workspaceId: first.id };
	} catch {}
	return { cwd: process.cwd() };
}
/**
* 在某节点上开会话（不发送任何消息）。
*
* - 节点已有会话且会话还活着 → 直接复用；
* - 主根父有会话 → 从它 fork（继承上下文，父子关系即主根关系）；
* - 否则 → 建一个全新会话（副根节点走这条，副根永远不会让上下文"接上"）。
*
* @param ctx 宿主上下文
* @param nodeId 画布节点
* @param options.forceNew 忽略已有会话，重新 fork/create 一个（"按当前连线重建上下文"）
*/
async function openConversation(ctx, nodeId, options = {}) {
	const h = host(ctx);
	const node = await getOrThrow$1(nodeId);
	const chain = await contextPath(nodeId);
	/**
	* 主根父节点（只走主根：副根不参与上下文）。
	*
	* 提到复用分支之前查，是因为"这个节点的记忆从哪来"在两条分支里都要回答。
	*/
	const parent = node.parentNodeId ? await getOrThrow$1(node.parentNodeId).catch(() => null) : null;
	const parentSession = parent?.sessionId ?? null;
	/** 复用已有会话时，按当前连线推断记忆来源（只用于展示，不影响行为） */
	const inheritedNow = parent ? parentSession ? "session" : "content" : "none";
	if (!options.forceNew && node.sessionId && h.agents.get(node.sessionId) !== void 0) return {
		nodeId,
		sessionId: node.sessionId,
		created: false,
		forked: false,
		inherited: inheritedNow,
		contextStale: node.contextStale,
		chain: summarizeChain(chain),
		hint: node.contextStale ? "这个节点的祖先被改过，已有会话的上下文可能过期。需要按当前连线重建就传 forceNew。" : "会话已存在，直接在里面接着聊。"
	};
	let sessionId;
	let forked = false;
	let inherited;
	if (parent && parentSession !== null) {
		/**
		* 父节点聊过 → **必须** fork 它的会话，这样父节点那整段对话历史
		* 就是这个节点的记忆。
		*
		* 载不回来（会话被删、属于别的 writer）时**直接报错**，不再退化成
		* "新建会话 + 把祖先正文拼进提示词" —— 那种做法只是看起来有上下文，
		* 模型并不真的记得，而且会把假设当成事实往下推。
		* 调用方会拿到这条消息，用户可以选择在父节点上重建会话、或断开主根线。
		*/
		if (!await ensureLive(ctx, parentSession)) throw new Error(`父节点「${parent.title || parent.id}」的会话载不回来，无法继承它的对话记忆。可以先在那个节点上点「重建上下文」开一个新会话，或者断开这条主根线，把它当根节点用。`);
		sessionId = (await h.sessionController.fork({ sessionId: parentSession })).sessionId;
		forked = true;
		inherited = "session";
	} else {
		sessionId = (await h.sessionController.create({
			...sessionLocation(h),
			sessionId: randomUUID()
		})).sessionId;
		inherited = parent ? "content" : "none";
	}
	await bindSession(nodeId, sessionId);
	return {
		nodeId,
		sessionId,
		created: true,
		forked,
		inherited,
		contextStale: false,
		chain: summarizeChain(chain),
		hint: inherited === "session" ? "已从父节点的会话 fork，它那整段对话记忆都在这个会话里。" : inherited === "content" ? "父节点还没有会话，只能继承它的正文（不是对话记忆）。" : "没有父节点，开了一个全新会话。"
	};
}
/**
* 在某节点上提问。
*
* 首轮会把「画布上下文 + 本轮要求」作为**一条**用户消息投递（设计文档 §6.1 ④）；
* 后续轮次只发问题本身 —— 同一会话内历史自然累积，不需要再组装上下文。
*
* @param ctx 宿主上下文
* @param nodeId 画布节点
* @param question 用户这一轮要问的话
* @param options.rebuild 先按当前连线重建上下文（fork 新会话），再提问
*/
async function askOnNode(ctx, nodeId, question, options = {}) {
	const h = host(ctx);
	const opened = await openConversation(ctx, nodeId, { forceNew: options.rebuild === true });
	/**
	* 要不要在这次提问前补上画布上下文？
	*
	* 判据是**这个会话有没有投递过上下文**（`ctxInjectEndSeq` 已落库），
	* 而不是"会话是不是刚建的"。差别很实际：用户可能先点「开始对话」
	* （只建会话、不发消息），再输入第一句话 —— 按"刚建的"判断会认为
	* 上下文已经给过了，于是模型全程不知道画布上有什么。
	*
	* 另一个分叉：从父会话 fork 出来的子会话，历史里已经带了**祖先链**，
	* 再整条链重投一遍是纯浪费 token，所以这种情况只补**当前节点自己**。
	*/
	const node = await getOrThrow$1(nodeId);
	const delivered = node.ctxInjectEndSeq !== null && node.sessionId === opened.sessionId;
	/**
	* 本节点当前生效的 NODE.md 规范（沿主根向上找最近一个）。
	*
	* 每轮都注入，而不是只在首轮给一次：用户在子节点换了规范，
	* 下一句话就该按新规范回答；而 fork 继承来的历史里可能还留着父节点的旧规范，
	* 所以正文里明确写了"优先于历史中的旧规范"。
	*/
	const instruction = await effectiveInstruction(nodeId);
	let text = question;
	if (!delivered) {
		/**
		* 首次投递的范围**只由 inherited 决定**，永远不投整条祖先链：
		*
		*   session  fork 已经把父节点的对话全继承了 → 只投**自己**
		*   content  父节点没有会话 → 投「父节点正文 + 自己」
		*   none     只投**自己**
		*
		* 投整条链是最省事但最错的做法：模型的"记忆"应该来自会话血缘，
		* 而不是每次把祖先的文字重新喂一遍（那会让它把假设当事实）。
		*/
		const chain = await contextPath(nodeId);
		text = wrapInjection(renderContext(opened.inherited === "content" && chain.length >= 2 ? chain.slice(-2) : chain.slice(-1)), question, instruction);
	} else if (instruction?.content) text = wrapInstruction(instruction, question);
	/**
	* 第二个参数是**必需的** AbortSignal（真实实现第一行就 `signal.throwIfAborted()`）。
	*
	* 这里用一个新的、永不 abort 的 signal：投递是"发出去就算数"，
	* 不该因为画布面板关掉就取消 —— 用户关面板不等于不想让它答。
	*/
	await h.sessionController.prompt({
		requestId: randomUUID(),
		sessionId: opened.sessionId,
		mode: "steer",
		content: [{
			type: "text",
			text
		}]
	}, new AbortController().signal);
	if (!delivered) await bindSession(nodeId, opened.sessionId, {
		startSeq: 0,
		endSeq: 1
	});
	return {
		...opened,
		contextDelivered: !delivered,
		deliveredChars: text.length,
		instruction: instruction ? {
			name: instruction.name,
			title: instruction.title,
			sourceNodeId: instruction.sourceNodeId,
			sourceTitle: instruction.sourceTitle,
			inherited: instruction.inherited,
			missing: instruction.missing,
			chars: instruction.chars
		} : null
	};
}
/**
* 读某节点的上下文，不建会话、不发消息。
*
* 这是"我现在到底会看到什么"的唯一可信答案：主根祖先链 + 自身，
* 渲染成可直接塞进模型窗口的文本。
*/
async function readContext(nodeId, options = {}) {
	const chain = await contextPath(nodeId);
	const node = await getOrThrow$1(nodeId);
	const rendered = renderContext(chain);
	return {
		nodeId,
		count: chain.length,
		contextStale: node.contextStale,
		sessionId: node.sessionId,
		/** 总上下文是否超过预算（超了 renderContext 会从根开始折叠） */
		needsFold: needsFold(chain),
		chain: summarizeChain(chain),
		...options.rendered === false ? {} : { rendered: wrapInjection(rendered, "") }
	};
}
//#endregion
//#region lib/types/bridge.js
/**
* 画布 Web ⇄ DSH 的本地桥（loopback HTTP + SSE）。
*
* ── 为什么需要它 ──
*
* 画布是**另一个 web 应用**（Next，默认 :3300），DSH 的会话在 DSH 进程里。
* 想在画布上"就着这个节点聊两句"，画布必须能命令 DSH 去 fork / 投递消息。
* DSH Web 只暴露一个 WebSocket mux（`/api/remote.mux`），让画布去实现那套
* 流式协议代价太大；而这个插件本来就在 DSH 进程内、手上就有
* `ctx.sessionController`，所以由它开一个**仅监听 127.0.0.1** 的小 HTTP 端点，
* 画布的 Next 路由服务端代理过来 —— 最短、最容易懂的一条路。
*
* ── 为什么用 SSE 而不是轮询 ──
*
* 模型回答是**流式产生**的。轮询只能看到"整条消息落库"那一刻，中间几秒到几十秒
* 面板是死的。DSH 内部有两条现成的通道：
*
*   `agent/assistant-stream`  逐块（text-delta），payload 里带 agent，可归到会话 —— 实时
*   `session/event`           落库事件（user/message、assistant/message）—— 持久
*
* 两条合起来：逐块文本给"打字效果"，落库事件保证"最终以日志为准"。
* 即使中间丢了几个 delta，最终显示的文字仍然和会话日志完全一致。
*
* ── 安全边界 ──
*
* 只 bind `127.0.0.1`，不监听外网；不设 token，因为同机任何进程本来就能
* 直接读那个 SQLite 库，加 token 只会增加复杂度而不增加安全。
* 真要跨机用，应该走 SSH 隧道而不是把它暴露出去。
*
* ── 与工具的关系 ──
*
* 工具（`canvas_ask_node` 等）是**模型**的入口；这个桥是**画布 UI**的入口。
* 两者调同一份 `conversation.ts`，所以行为一致 —— 不会出现"UI 里问的跟模型
* 问的结果不一样"。
*/
/** 默认端口。画布侧用 CANVAS_BRIDGE_PORT 对齐 */
const BRIDGE_PORT = Number(process.env.CANVAS_BRIDGE_PORT ?? 3399);
const BRIDGE_HOST = "127.0.0.1";
/** SSE 心跳间隔：空转发会被中间代理掐连接，定期发注释保活 */
const HEARTBEAT_MS = 15e3;
/**
* 这条 user 消息是"人打的字"吗？
*
* DSH 除了用户输入，还会往会话里写若干**内部** user 消息（skill 目录、
* 运行时快照、预设指令、goal 回合…），它们都带 `data.source.kind`。
* 画布面板只该显示真人说的话，否则一打开就是几屏 `<system-reminder>`。
*
* 缺 `source` 时按"人说的"处理（老数据 / 外部写入），宁多显示不漏。
*/
function isHumanMessage(source) {
	const kind = source?.kind;
	return kind === void 0 || kind === "user";
}
/**
* 把画布注入的「【画布上下文】/【节点规范】…【本轮要求】…」拆开。
*
* 前面那一大段（上下文与规范）是给模型看的（可能几千字），面板里不该整段铺开；
* 只保留本轮要求，并回报被隐藏的字符数，让界面能说一句"含画布上下文 N 字"。
*/
function splitInjection(text) {
	const isInjection = text.startsWith("【画布上下文】") || text.startsWith("【节点规范】");
	if (!isInjection) return { text };
	const at = text.indexOf("【本轮要求】");
	if (at < 0) return {
		text: "（本轮没有额外要求）",
		injectedChars: text.length
	};
	return {
		text: text.slice(at + 6).trim() || "（本轮没有额外要求）",
		injectedChars: at
	};
}
/** 只取消息里的文本块 */
function textOf(blocks) {
	return (blocks ?? []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n").trim();
}
/**
* 把会话事件里"看得见的消息"抽出来。
*
* 只认 `user/message` 与 `assistant/message` 两种：
*   - 工具调用、推理过程、请求头这些都不进面板（用户要的是对话本身）；
*   - `surfaceOp: replace` 的折叠历史这里不重放 —— 面板是"最近发生了什么"，
*     不是审计视图；要看完整历史去 DSH 里看那个会话。
*/
function messagesOf(agent) {
	const out = [];
	for (const e of agent.session.snapshotEvents()) if (e.type === "user/message") {
		const msg = e.data;
		if (!isHumanMessage(msg.source)) continue;
		const raw = textOf(msg.content);
		if (!raw) continue;
		const { text, injectedChars } = splitInjection(raw);
		if (text) out.push({
			seq: e.seq,
			time: e.time,
			role: "user",
			text,
			injectedChars
		});
	} else if (e.type === "assistant/message") {
		const data = e.data;
		const text = textOf(data.message?.content);
		if (text) out.push({
			seq: e.seq,
			time: e.time,
			role: "assistant",
			text
		});
	}
	return out.slice(-200);
}
function json(res, status, body) {
	const text = JSON.stringify(body);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(text),
		"cache-control": "no-store"
	});
	res.end(text);
}
async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	if (chunks.length === 0) return {};
	try {
		const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		return typeof parsed === "object" && parsed !== null ? parsed : {};
	} catch {
		return {};
	}
}
/** 从 ctx 里取活着的 agent（会话重启后就没了，面板据此显示"已断开"） */
function liveAgent(ctx, sessionId) {
	if (!sessionId) return void 0;
	return ctx.agents.get(sessionId);
}
/** 组装面板要的整份状态（GET /conversation 与 SSE 的 state 帧共用） */
async function snapshot(ctx, nodeId, unrevivable) {
	const node = await getOrThrow$1(nodeId);
	const chain = await contextPath(nodeId);
	/**
	* 会话不在内存里时**先唤醒再读**。
	*
	* 否则 DSH 重启后打开"详情"会看到"还没有消息"，而这个节点明明聊过 ——
	* 历史在持久化日志里，只是没载入内存。唤醒只发生一次，
	* 之后 `agents.get` 一直命中。
	*/
	let revived = false;
	if (node.sessionId && liveAgent(ctx, node.sessionId) === void 0 && !unrevivable.has(node.sessionId)) {
		revived = await ensureLive(ctx, node.sessionId);
		if (!revived) unrevivable.add(node.sessionId);
	}
	const agent = liveAgent(ctx, node.sessionId);
	const messages = agent ? messagesOf(agent) : [];
	/**
	* 这个节点的"记忆"从哪来。
	*
	* 面板上必须说清这件事 —— 以前显示「上下文 N 个节点（主根链）」，
	* 会让人以为整条祖先链的内容都被塞进了提示词。实际上：
	* 父节点聊过就从它的会话 fork（真记忆），没聊过才继承它的正文。
	*/
	const parent = node.parentNodeId ? await getOrThrow$1(node.parentNodeId).catch(() => null) : null;
	return {
		inherited: parent ? parent.sessionId ? "session" : "content" : "none",
		parentTitle: parent ? parent.title : null,
		nodeId,
		/** 会话绑定状态：未开始 / 已绑定且活着 / 已绑定但进程重启了 */
		sessionId: node.sessionId,
		connected: agent !== void 0,
		/** 本次是"唤醒了一个冷会话"才读到历史的（面板可以提示一句） */
		revived,
		contextStale: node.contextStale,
		/** 上下文链摘要（根 → 当前），面板用它画"这条链" */
		chain: chain.map((n, i) => ({
			index: i + 1,
			nodeId: n.id,
			title: n.title,
			chars: n.contentMd.length,
			files: n.files?.length ?? 0,
			isCurrent: i === chain.length - 1
		})),
		rendered: wrapInjection(renderContext(chain), ""),
		/** 本节点当前生效的 NODE.md 规范（面板据此显示“按什么规范回答”） */
		instruction: await instructionInfoForNode(nodeId),
		messages
	};
}
/**
* 启动桥。端口被占用时**返回 null 而不是抛** ——
* 桥挂了只影响画布上的对话面板，不该拖垮整个插件的其它工具。
*/
/**
* 界面产物目录。
*
* 打包后是 `index.js` 旁边的 `ui/`；源码形态下没有这个目录（返回 false，
* 交回给后续路由），所以开发时仍然是"Next 出界面 + 桥出 API"两段式。
*/
const UI_DIR = join(import.meta.dirname ?? ".", "ui");
const CONTENT_TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".txt": "text/plain; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2"
};
/**
* 把一个 URL 路径映射到 `ui/` 下的文件并写回去。
*
* 返回 true 表示"已经处理完了"（含 404），调用方直接 return。
* 目录存在但没有 `ui/` 时返回 false —— 让后续路由继续。
*/
function serveStatic(res, pathname) {
	if (!existsSync(UI_DIR)) return false;
	const decoded = decodeURIComponent(pathname);
	const rel = normalize(decoded).replace(/^([/\\.]+)/, "");
	const candidates = [resolve(UI_DIR, rel), resolve(UI_DIR, rel, "index.html")];
	if (/^\/canvas(\/|$)/.test(decoded)) candidates.unshift(resolve(UI_DIR, "canvas", "index.html"));
	for (const file of candidates) {
		if (!file.startsWith(resolve(UI_DIR))) continue;
		if (!existsSync(file)) continue;
		let stat;
		try {
			stat = statSync(file);
		} catch {
			continue;
		}
		if (!stat.isFile()) continue;
		const body = readFileSync(file);
		/**
		* 注入的阅读器 / KaTeX 资源不带内容哈希，升级插件后必须让浏览器重新取，
		* 否则用户会一直用旧版 canvas-tools.js。其余带哈希的 Next 产物继续长缓存。
		*/
		const noCache = file.endsWith(".html") || /\/(canvas-tools\.(?:js|css)|vendor\/katex\/)/.test(decoded);
		res.writeHead(200, {
			"content-type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
			"content-length": String(body.byteLength),
			"cache-control": noCache ? "no-store" : "public, max-age=31536000, immutable"
		});
		res.end(body);
		return true;
	}
	const notFound = resolve(UI_DIR, "404.html");
	if (existsSync(notFound)) {
		const body = readFileSync(notFound);
		res.writeHead(404, {
			"content-type": "text/html; charset=utf-8",
			"content-length": String(body.byteLength)
		});
		res.end(body);
		return true;
	}
	return false;
}
function startBridge(deps) {
	const { ctx } = deps;
	/** 所有在线 SSE 订阅者 */
	const clients = /* @__PURE__ */ new Set();
	/** 给一个订阅者写一帧。写失败就当它断了，顺手摘掉 */
	function send(client, event, data) {
		try {
			if (!client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) clients.delete(client);
		} catch {
			clients.delete(client);
		}
	}
	/**
	* 注册一个订阅，并返回"拆掉它"的函数。
	*
	* http 路由和 `streamResponse()`（返回标准 Response）共用这一段 —— 首帧快照、
	* 心跳、断线清理只写一遍，免得两条路慢慢漂移。
	*/
	function subscribeStream(nodeId, write) {
		const client = {
			nodeId,
			write,
			close: () => cleanup()
		};
		clients.add(client);
		const beat = setInterval(() => {
			if (!write(": ping\n\n")) cleanup();
		}, HEARTBEAT_MS);
		let done = false;
		function cleanup() {
			if (done) return;
			done = true;
			clearInterval(beat);
			clients.delete(client);
			if (![...clients].some((c) => c.nodeId === nodeId)) {
				for (const [sid, nid] of nodeBySession) if (nid === nodeId) nodeBySession.delete(sid);
			}
		}
		return cleanup;
	}
	/** 广播给"正在看同一节点"的订阅者 */
	function broadcast(nodeId, event, data) {
		for (const client of clients) if (client.nodeId === nodeId) send(client, event, data);
	}
	/** 会话 id -> 节点 id。delta / 落库事件只带会话，需要反查是哪个节点 */
	const nodeBySession = /* @__PURE__ */ new Map();
	/**
	* 唤醒失败过的会话。画布每 2 秒轮询，如果对一个**确实载不回来**的会话
	* （已被删除、属于别的 writer）反复 `resolveAgent`，就会每 2 秒撞一次 IO。
	* 记住失败，本次进程生命周期内不再重试。
	*/
	const unrevivable = /* @__PURE__ */ new Set();
	/**
	* 把一个节点的对话包成**标准 SSE Response**。
	*
	* 和 http 路由共用 `subscribeStream`：首帧快照、心跳、断线清理只有一份实现。
	* 标准 `Response` 的形态是为了让 `createCanvasApi` 能直接返回它 ——
	* 那套路由器是 `Request → Response`，不认 Node 的 `ServerResponse`。
	*/
	async function streamResponse(nodeId) {
		const snap = await snapshot(ctx, nodeId, unrevivable);
		if (snap.sessionId) nodeBySession.set(snap.sessionId, nodeId);
		let cleanup = () => {};
		const body = new ReadableStream({
			start(controller) {
				const encoder = new TextEncoder();
				const write = (chunk) => {
					try {
						controller.enqueue(encoder.encode(chunk));
						return true;
					} catch {
						return false;
					}
				};
				cleanup = subscribeStream(nodeId, write);
				send({
					nodeId,
					write,
					close: cleanup
				}, "state", snap);
			},
			cancel() {
				cleanup();
			}
		});
		return new Response(body, {
			status: 200,
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-store, no-transform",
				connection: "keep-alive",
				"x-accel-buffering": "no"
			}
		});
	}
	const api = createCanvasApi({ conversation: {
		snapshot: async (nodeId) => {
			const snap = await snapshot(ctx, nodeId, unrevivable);
			if (snap.sessionId) nodeBySession.set(snap.sessionId, nodeId);
			return snap;
		},
		open: (nodeId, forceNew) => openConversation(ctx, nodeId, { forceNew }),
		ask: (nodeId, question, rebuild) => askOnNode(ctx, nodeId, question, { rebuild }),
		ackStale: async (nodeId) => {
			const node = await clearStale(nodeId);
			broadcast(nodeId, "stale", { contextStale: false });
			return node;
		},
		stream: (nodeId) => streamResponse(nodeId)
	} });
	/** 统一取 agent 的会话 id（agent.id 就是 sessionId） */
	const sessionIdOf = (agent) => agent?.id;
	/**
	* 订阅宿主事件。没有事件总线（`ctx.on` 不存在）时**静默跳过** ——
	* 那种宿主下流式推送降级成"只有快照"，面板照样能用（走轮询），
	* 不该因为一个可选能力缺失就把整个桥搞崩。
	*
	* 参数类型故意留成 `any[]`：这是 cordis 事件总线的边界，各事件载荷形状不同，
	* 在这里逐个声明只会把类型噪音堆在订阅处；三个订阅各自在回调里显式收窄。
	*/
	const subscribe = (name, fn) => {
		const on = ctx.on;
		if (typeof on === "function") on.call(ctx, name, fn);
	};
	/**
	* 逐块文本。
	*
	* `agent/assistant-stream` 是 **agent 作用域**的事件，payload 里带 agent，
	* 所以能准确归到会话。不能省这一步拿"当前正在跑的那个 agent"去猜 ——
	* 画布上同时有两个节点在对话时会串线。
	*/
	subscribe("agent/assistant-stream", ({ agent, frame }) => {
		const sessionId = sessionIdOf(agent);
		if (!sessionId) return;
		const nodeId = nodeBySession.get(sessionId);
		if (!nodeId) return;
		const f = frame;
		if (f.type === "start") {
			broadcast(nodeId, "turn", { phase: "start" });
			return;
		}
		if (f.type === "end") {
			broadcast(nodeId, "turn", { phase: "end" });
			return;
		}
		const chunk = f.chunk;
		if (chunk?.type === "text-delta" && typeof chunk.text === "string" && chunk.text) broadcast(nodeId, "delta", { text: chunk.text });
	});
	/**
	* 落库事件。这是**最终以日志为准**的那一路：
	* 增量文本可能丢（断线、重连），但用户消息和最终回答一定过这里。
	*/
	subscribe("session/event", (session, event) => {
		const sessionId = session?.id;
		if (!sessionId) return;
		const nodeId = nodeBySession.get(sessionId);
		if (!nodeId) return;
		if (event.type === "user/message") {
			const data = event.data;
			if (!isHumanMessage(data.source)) return;
			const raw = textOf(data.content);
			if (!raw) return;
			const { text, injectedChars } = splitInjection(raw);
			if (text) broadcast(nodeId, "message", {
				seq: event.seq,
				time: event.time,
				role: "user",
				text,
				injectedChars
			});
			return;
		}
		if (event.type === "assistant/message") {
			const data = event.data;
			const text = textOf(data.message?.content);
			if (text) {
				broadcast(nodeId, "message", {
					seq: event.seq,
					time: event.time,
					role: "assistant",
					text
				});
				/**
				* 把回答预览写回节点，供**画布卡片**渲染（不打开面板也能看到这轮说了什么）。
				*
				* 为什么落库而不是让画布实时读会话：画布每 2 秒轮询，如果每次都读
				* 所有节点的会话日志，CPU 会被吃满。存一份截断预览最划算。
				* 轮数取该会话里 assistant/message 的条数 —— 第一次问答就是「第 1 轮」。
				*/
				(async () => {
					try {
						const agent = liveAgent(ctx, sessionId);
						await recordAnswer(sessionId, text, agent ? agent.session.snapshotEvents().filter((e) => e.type === "assistant/message").length : 1);
					} catch {}
				})();
			}
		}
	});
	/** agent 开始/结束跑：面板用它显示"思考中" */
	subscribe("agent/status", ({ agent, status }) => {
		const sessionId = sessionIdOf(agent);
		if (!sessionId) return;
		const nodeId = nodeBySession.get(sessionId);
		if (!nodeId) return;
		broadcast(nodeId, "status", { running: status === "running" });
	});
	const server = createServer((req, res) => {
		(async () => {
			const url = new URL(req.url ?? "/", `http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
			const route = `${req.method ?? "GET"} ${url.pathname}`;
			try {
				/**
				* 画布 API：整个 `/api/*` 都交给统一路由器。
				*
				* 把 `IncomingMessage` 包成标准 `Request`（body 转成 Web 流，multipart 上传
				* 才能直接 `formData()`），再把 `Response` 逐块写回。
				*/
				if (url.pathname.startsWith("/api/")) {
					const method = req.method ?? "GET";
					const hasBody = method !== "GET" && method !== "HEAD";
					const response = await api(new Request(url, {
						method,
						headers: req.headers,
						body: hasBody ? Readable.toWeb(req) : void 0,
						...hasBody ? { duplex: "half" } : {}
					}));
					const headers = {};
					response.headers.forEach((value, key) => {
						headers[key] = value;
					});
					res.writeHead(response.status, headers);
					if (response.body) {
						const reader = response.body.getReader();
						for (;;) {
							const { done, value } = await reader.read();
							if (done) break;
							res.write(Buffer.from(value));
						}
					}
					res.end();
					return;
				}
				if (route === "GET /health") {
					json(res, 200, {
						ok: true,
						port: BRIDGE_PORT,
						pid: process.pid,
						streams: clients.size
					});
					return;
				}
				/**
				* 画布页面统一跳到带版本号的地址。
				*
				* 原因：`/canvas-tools.js` 早期被长缓存发出去过，浏览器可能一直用旧脚本，
				* 表现为"节点上没有规范入口"。带 `?v=3` 的地址是一个新的缓存键，
				* 能确保拿到当前版本；服务端再配合 `no-store`，以后升级不会重演。
				*/
				if ((req.method === "GET" || req.method === "HEAD") && (url.pathname === "/" || /^\/canvas(\/|$)/.test(url.pathname)) && !url.searchParams.has("v")) {
					const params = new URLSearchParams(url.search);
					params.set("v", "3");
					res.writeHead(302, {
						location: `${url.pathname}?${params.toString()}`,
						"cache-control": "no-store"
					});
					res.end();
					return;
				}
				if (route === "GET /conversation") {
					const nodeId = url.searchParams.get("nodeId") ?? "";
					if (!nodeId) {
						json(res, 400, { error: "nodeId 必填" });
						return;
					}
					const snap = await snapshot(ctx, nodeId, unrevivable);
					if (snap.sessionId) nodeBySession.set(snap.sessionId, nodeId);
					json(res, 200, snap);
					return;
				}
				if (route === "GET /conversation/stream") {
					const nodeId = url.searchParams.get("nodeId") ?? "";
					if (!nodeId) {
						json(res, 400, { error: "nodeId 必填" });
						return;
					}
					const snap = await snapshot(ctx, nodeId, unrevivable);
					if (snap.sessionId) nodeBySession.set(snap.sessionId, nodeId);
					res.writeHead(200, {
						"content-type": "text/event-stream; charset=utf-8",
						"cache-control": "no-store, no-transform",
						connection: "keep-alive",
						"x-accel-buffering": "no"
					});
					const write = (chunk) => {
						try {
							res.write(chunk);
							return true;
						} catch {
							return false;
						}
					};
					const cleanup = subscribeStream(nodeId, write);
					send({
						nodeId,
						write,
						close: cleanup
					}, "state", snap);
					req.on("close", cleanup);
					res.on("close", cleanup);
					res.on("error", cleanup);
					return;
				}
				if (route === "POST /conversation/open") {
					const body = await readBody(req);
					const nodeId = String(body.nodeId ?? "");
					if (!nodeId) {
						json(res, 400, { error: "nodeId 必填" });
						return;
					}
					const opened = await openConversation(ctx, nodeId, { forceNew: body.forceNew === true });
					nodeBySession.set(opened.sessionId, nodeId);
					broadcast(nodeId, "reset", {});
					json(res, 200, toJson(opened));
					return;
				}
				if (route === "POST /conversation/ask") {
					const body = await readBody(req);
					const nodeId = String(body.nodeId ?? "");
					const question = String(body.question ?? "").trim();
					if (!nodeId || !question) {
						json(res, 400, { error: "nodeId 与 question 都必填" });
						return;
					}
					const asked = await askOnNode(ctx, nodeId, question, { rebuild: body.rebuild === true });
					nodeBySession.set(asked.sessionId, nodeId);
					json(res, 200, toJson(asked));
					return;
				}
				if (route === "POST /conversation/ack-stale") {
					const body = await readBody(req);
					const nodeId = String(body.nodeId ?? "");
					if (!nodeId) {
						json(res, 400, { error: "nodeId 必填" });
						return;
					}
					const node = await clearStale(nodeId);
					broadcast(nodeId, "stale", { contextStale: false });
					json(res, 200, toJson(node));
					return;
				}
				/**
				* 画布界面（静态文件）。
				*
				* 打包后界面产物在包内的 `ui/`，由这个桥直接托管 —— 于是"一个 tgz、
				* 装进 DSH、打开侧栏按钮"就完整可用，不需要再起 3300 那个 Next 应用。
				*
				* 路由约定：
				*   /                 → ui/index.html
				*   /canvas, /canvas/<任意 id>  → ui/canvas/index.html（同一个壳，运行时读地址里的 id）
				*   /<_next/资源等>    → 按文件找
				*   找不到            → ui/404.html
				*
				* 开发时（源码形态）没有 `ui/` 目录，这里直接跳过，不干扰其它路由。
				*/
				if (req.method === "GET" || req.method === "HEAD") {
					if (serveStatic(res, url.pathname)) return;
				}
				json(res, 404, { error: `未知路由 ${route}` });
			} catch (err) {
				json(res, 500, { error: err instanceof Error ? err.message : String(err) });
			}
		})();
	});
	try {
		server.listen(BRIDGE_PORT, BRIDGE_HOST);
	} catch {
		return null;
	}
	server.on("error", () => {});
	return {
		port: BRIDGE_PORT,
		close: () => {
			for (const client of clients) try {
				client.close();
			} catch {}
			clients.clear();
			server.close();
		}
	};
}
//#endregion
//#region lib/types/index.js
/**
* 画布工具 —— DeepSeek Harness 的 host 插件（进程内，方案 A）。
*
* 设计要点：
*   - 通过 `ctx.tools.register(defineTool({...}))` 注册，与 tool-cordis 同构；
*   - 直接 import `@canvas/core` 的 services（不起子进程、不复刻 MCP 层）；
*   - 数据目录落在 DSH 仓库的 `data/canvas`（可用 CANVAS_DATA_DIR 覆盖）；
*   - 首次加载时跑一次迁移，之后只读判断。
*
* 行为约定（同时写给模型，避免它每步都问用户）：
*   - 新建节点/连线 = 加法，直接做；
*   - 覆盖用户已写内容 = 需要确认，写回带 expectedRevision。
*/
const name = "canvas";
/**
* 依赖声明。**必须写全**：Cordis 在运行时按这个列表做属性代理，
* 没列进去的服务一访问就抛 `cannot get property "x" without inject`
* （我就在这里踩过一次 —— 类型上强转能过，运行时才炸）。
*
*   tools              注册工具
*   sessionController  开会话 / fork / 投递消息（对话树的 P3 全靠它）
*   agents             按会话 id 取活着的 agent（读消息、判存活）
*   sessions           判断某个会话是否还在（决定 fork 还是新建）
*/
const inject = [
	"tools",
	"sessionController",
	"agents",
	"sessions"
];
/**
* 数据目录默认落在 DSH 仓库的 data/canvas。
*
* 必须在第一次访问数据库之前设置 —— @canvas/core 的 getDb 是懒加载，
* 因此在 apply 顶部设置仍然有效。
*/
function ensureDataDir() {
	if (!process.env.CANVAS_DATA_DIR) process.env.CANVAS_DATA_DIR = path.join(process.cwd(), "data", "canvas");
}
/** 画布 Web 的地址。按钮和工具都用它，保持一致 */
const CANVAS_URL = (process.env.CANVAS_WEB_URL ?? "http://127.0.0.1:3300").replace(/\/+$/, "");
/** 画布仓库位置（含已构建的 apps/web） */
const CANVAS_APP_DIR = process.env.CANVAS_APP_DIR ?? "E:/UIc/sprab/canvas-product/apps/web";
const NEXT_BIN = process.env.CANVAS_NEXT_BIN ?? "E:/UIc/sprab/canvas-product/node_modules/next/dist/bin/next";
/** 服务是不是已经起来了 */
async function canvasIsUp(timeoutMs = 800) {
	try {
		return (await fetch(CANVAS_URL, { signal: AbortSignal.timeout(timeoutMs) })).status < 500;
	} catch {
		return false;
	}
}
let ensurePromise = null;
/**
* 确保画布服务在跑；没跑就拉起来。
*
* 为什么要由 host 半来做：静态客户端半没有 `host.call`（那是动态插件的机制），
* 浏览器里也不能起进程。所以"点按钮就能用"实际是靠 host 半先把服务拉起来。
*
* 幂等：已在跑就直接返回；并发调用共用同一个 Promise，不会拉起第二个。
*/
async function ensureCanvasServer() {
	if (await canvasIsUp()) return true;
	if (ensurePromise) return ensurePromise;
	ensurePromise = (async () => {
		try {
			const child = spawn(process.execPath, [
				NEXT_BIN,
				"start",
				"-p",
				String(new URL(CANVAS_URL).port || 80),
				"-H",
				"127.0.0.1"
			], {
				cwd: CANVAS_APP_DIR,
				env: {
					...process.env,
					CANVAS_DATA_DIR: process.env.CANVAS_DATA_DIR ?? path.join(process.cwd(), "data", "canvas")
				},
				detached: true,
				stdio: "ignore",
				windowsHide: true
			});
			/* 拉起失败（如 CANVAS_APP_DIR / NEXT_BIN 路径不存在）只影响画布 Web 服务本身，
			   绝不能让 error 事件冒泡成未捕获异常杀掉整个宿主进程。 */
			child.on("error", () => {});
			child.unref();
			for (let i = 0; i < 60; i += 1) {
				if (await canvasIsUp(500)) return true;
				await new Promise((r) => setTimeout(r, 500));
			}
			return false;
		} catch {
			return false;
		} finally {
			ensurePromise = null;
		}
	})();
	return ensurePromise;
}
const TEXT_OUTPUT = (value) => [{
	type: "text",
	text: JSON.stringify(value, null, 2)
}];
/**
* 迁移目录。
*
* - 仓库内直接跑源码（`main: src/index.ts`）：包里没有 `migrations/`，
*   传给 core 的是 undefined，它按自己 `dist/db` 的位置上推两级 —— 正确。
* - 打成独立 npm 包：`@canvas/core` 被内联进 `lib/index.js`，core 的"上推两级"
*   会指到插件的上一级（不存在），所以必须用**包里自带**的那份。
*/
const LOCAL_MIGRATIONS = path.join(import.meta.dirname ?? "", "migrations");
const migrationsFolder = existsSync(LOCAL_MIGRATIONS) ? LOCAL_MIGRATIONS : void 0;
function apply(ctx) {
	ensureDataDir();
	ensureInstructionLibrary();
	runMigrations(migrationsFolder);
	ensureCanvasServer();
	/**
	* 画布对话面板走的本地桥（仅 127.0.0.1）。
	*
	* 端口占用时 startBridge 返回 null，这里只留一条日志 —— 桥挂了只影响
	* 画布上的对话面板，其余画布工具照常可用。
	*/
	const bridge = startBridge({ ctx });
	if (bridge === null) console.warn(`[canvas] 本地桥未启动（端口 ${BRIDGE_PORT} 被占用？），画布对话面板会显示"未连接"`);
	ctx.effect(() => () => bridge?.close());
	ctx.tools.register(defineTool({
		name: "canvas_list",
		description: "列出用户的所有画布（含项目归属与节点数）。不确定该操作哪张画布时先调这个，不要猜 canvasId。",
		parameters: {},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute() {
			return {
				canvases: await list$1({ includeArchived: true }),
				projects: await list({ includeArchived: true }),
				dataDir: dbPath()
			};
		},
		presentCall: () => ({
			card: "generic",
			kind: "read",
			title: "列出画布"
		})
	}));
	ctx.tools.register(defineTool({
		name: "canvas_create_node",
		description: "在画布上新建节点。需要新增内容时直接创建，不要先问用户是否添加——用户打开画布就是授权。节点**不分类型**：有正文就是一段话，有附件就是一个文件，聊过就是有对话；正文可以为空。",
		parameters: {
			canvasId: {
				type: "string",
				required: true,
				description: "目标画布 id（来自 canvas_list）"
			},
			title: {
				type: "string",
				description: "节点标题"
			},
			contentMd: {
				type: "string",
				description: "节点正文（Markdown）"
			},
			x: {
				type: "number",
				description: "摆放位置 x"
			},
			y: {
				type: "number",
				description: "摆放位置 y"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			const node = await create$1({
				canvasId: args.canvasId,
				title: args.title ?? "",
				contentMd: args.contentMd ?? "",
				pos: {
					x: args.x ?? 0,
					y: args.y ?? 0
				}
			});
			return {
				nodeId: node.id,
				revision: node.revision
			};
		},
		presentCall: (args) => ({
			card: "generic",
			kind: "edit",
			title: `新建节点：${args.title || "未命名"}`
		})
	}));
	/**
	* 上下文读取。
	*
	* 这是对话树的核心只读入口：上下文 = 主根祖先链 + 自身。
	* 强调"不含后代/兄弟"是刻意的 —— 模型很容易以为"整张画布都算上下文"，
	* 于是去猜用户没给的内容。
	*/
	ctx.tools.register(defineTool({
		name: "canvas_get_context",
		description: "取某个画布节点的对话上下文：沿**主根**向上的祖先链 + 它自己，渲染成可直接阅读的文本。上下文**不包含**它的后代节点、兄弟分支，也不包含副根连线。在这个节点上回答用户之前先调它，不要自己翻整张画布。返回 contextStale=true 表示祖先被改过，现有会话的上下文可能已过期。",
		parameters: {
			nodeId: {
				type: "string",
				required: true,
				description: "要取上下文的节点 id"
			},
			rendered: {
				type: "boolean",
				description: "是否返回渲染好的注入文本，默认 true；只要清单可以传 false"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			return toJson(await readContext(args.nodeId, { rendered: args.rendered !== false }));
		},
		presentCall: () => ({
			card: "generic",
			kind: "read",
			title: "读取画布上下文"
		})
	}));
	/**
	* 节点规范（NODE.md）：列库、读正文、给节点选规范。
	*
	* 与画布界面的「MD 阅读器 → 规范」是同一套数据 / 同一套接口，
	* 所以模型在对话里改的规范，用户刷新界面就能看到，反之亦然。
	*/
	ctx.tools.register(defineTool({
		name: "canvas_list_instructions",
		description: "列出画布节点可用的回答规范（NODE.md，例如 TUTOR.md）。节点选择某个规范后，之后在该节点上的对话会按该规范的写法回答；子节点选择别的规范即可覆盖上游。",
		parameters: {},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute() {
			return {
				dir: instructionsDir(),
				items: listInstructionFiles()
			};
		},
		presentCall: () => ({
			card: "generic",
			kind: "read",
			title: "列出节点规范"
		})
	}));
	ctx.tools.register(defineTool({
		name: "canvas_read_instruction",
		description: "读取一个节点规范（NODE.md）的完整正文。用户说「看看 TUTOR.md 写了什么」「这个规范要求什么」时用它。",
		parameters: { name: {
			type: "string",
			required: true,
			description: "规范文件名，例如 TUTOR.md（来自 canvas_list_instructions）"
		} },
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			const name = normalizeInstructionName(args.name);
			return {
				name,
				title: instructionTitleOf(name, readInstructionContent(name)),
				content: readInstructionContent(name),
				dir: instructionsDir()
			};
		},
		presentCall: (args) => ({
			card: "generic",
			kind: "read",
			title: `读取规范：${args.name}`
		})
	}));
	ctx.tools.register(defineTool({
		name: "canvas_set_node_instruction",
		description: "给某个画布节点选择回答规范（NODE.md）。选定后，该节点之后的对话会按该规范回答；子节点选择别的规范会覆盖主根上游。传空字符串表示清除本节点的选择、重新继承上游。",
		parameters: {
			nodeId: {
				type: "string",
				required: true,
				description: "画布节点 id"
			},
			name: {
				type: "string",
				required: true,
				description: "规范文件名（如 TUTOR.md）；空字符串 = 清除并继承上游"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			return toJson(await setNodeInstruction(args.nodeId, args.name));
		},
		presentCall: (args) => ({
			card: "generic",
			kind: "edit",
			title: args.name ? `选择节点规范：${args.name}` : "清除节点规范"
		})
	}));
	/**
	* 开会话 / 提问。
	*
	* 两个工具分工：
	*   open_conversation  只建会话、不写消息（用户想自己接着聊）
	*   ask_node           建会话（如需要）+ 把问题发进去（要一个回答）
	*/
	ctx.tools.register(defineTool({
		name: "canvas_open_conversation",
		description: "在某个画布节点上开启对话会话，但**不发送任何消息**。一个节点对应一个会话：节点已有的会话会被复用；否则从主根父节点的会话 fork（继承历史上下文），没有主根父时新建一个全新会话。返回的 sessionId 就是这段对话的身份，用户可以在 DSH 里切过去接着聊。",
		parameters: {
			nodeId: {
				type: "string",
				required: true,
				description: "画布节点 id"
			},
			forceNew: {
				type: "boolean",
				description: "为 true 时忽略已有会话，按当前连线重新 fork 一个（上下文已过期时用）"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			return toJson(await openConversation(ctx, args.nodeId, { forceNew: args.forceNew === true }));
		},
		presentCall: () => ({
			card: "generic",
			kind: "edit",
			title: "开启节点对话"
		})
	}));
	ctx.tools.register(defineTool({
		name: "canvas_ask_node",
		description: "在某个画布节点上向模型提问并等它作答。首轮会把「画布上下文（主根链）+ 本轮问题」作为一条消息投递，之后只发问题本身——同一会话内历史自然累积，不重复付费。若节点或其主根上游选择了 NODE.md 规范（如 TUTOR.md），每轮都会带上当前生效的规范，子节点选择可覆盖上游。用户说「就着画布上这个节点问一下」「在这块内容上继续」时用它。",
		parameters: {
			nodeId: {
				type: "string",
				required: true,
				description: "画布节点 id"
			},
			question: {
				type: "string",
				required: true,
				description: "这一轮要问的话"
			},
			rebuild: {
				type: "boolean",
				description: "为 true 时先按当前连线重建上下文（fork 新会话）再提问"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			return toJson(await askOnNode(ctx, args.nodeId, args.question, { rebuild: args.rebuild === true }));
		},
		presentCall: (args) => ({
			card: "generic",
			kind: "edit",
			title: `在节点上提问：${args.question.slice(0, 40)}`
		})
	}));
	ctx.tools.register(defineTool({
		name: "canvas_set_edge_role",
		description: "把画布上一条连线在「主根」与「副根」之间切换。主根 = 进上下文（把历史串起来）；副根 = 不进上下文（另开一个话题）。升为主根会校验「一个节点只能有一条主根入边」和「不能成环」，违反会被拒绝。",
		parameters: {
			edgeId: {
				type: "string",
				required: true,
				description: "连线 id（来自 canvas_get）"
			},
			role: {
				type: "string",
				required: true,
				enum: ["main", "branch"],
				description: "main=主根（进上下文）；branch=副根（不进上下文）"
			}
		},
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			return toJson(await setRole({
				edgeId: args.edgeId,
				role: args.role
			}));
		},
		presentCall: () => ({
			card: "generic",
			kind: "edit",
			title: "修改连线类型"
		})
	}));
	/**
	* 打开画布 UI。
	*
	* DSH 的 Web GUI 和画布是**两个 web 应用**（不同端口），所以这里不强求内嵌，
	* 而是把地址交给用户/界面：工具输出里的 URL 在 GUI 里是可点击的。
	*
	* 端口：CANVAS_WEB_URL 优先，否则 http://127.0.0.1:3300（画布开发/试用端口）。
	*/
	ctx.tools.register(defineTool({
		name: "canvas_open",
		description: "给出画布 Web UI 的地址，供用户点开。用户想「看看画布」「打开画布界面」时用它，不要在回答里手写地址。",
		parameters: { canvasId: {
			type: "string",
			description: "可选：要直接打开的画布 id"
		} },
		output: {
			schema: { type: "json" },
			render: (_args, value) => TEXT_OUTPUT(value)
		},
		async execute(args) {
			const ready = await ensureCanvasServer();
			const base = CANVAS_URL;
			return {
				url: args.canvasId ? `${base}/canvas/${args.canvasId}` : base,
				hint: args.canvasId ? "直接打开该画布" : "画布列表页",
				note: ready ? "画布服务已在运行" : "画布服务启动失败，请检查 CANVAS_APP_DIR / CANVAS_NEXT_BIN 是否正确"
			};
		},
		presentCall: () => ({
			card: "generic",
			kind: "read",
			title: "打开画布"
		})
	}));
}
//#endregion
export { apply, ensureCanvasServer, inject, name };
