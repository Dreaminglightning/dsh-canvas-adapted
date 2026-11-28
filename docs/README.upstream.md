# @deepseek-ai/dsh-canvas

DeepSeek Harness 的画布插件：**一个节点 = 一个对话位置**，节点之间用连线表达"接着谁的上下文"。

## 1.0.1 新增

### 侧边栏 MD 阅读器

画布页左侧新增「MD 阅读」入口，打开后是一个独立的阅读侧边栏：

- 渲染 Markdown：标题、列表、表格、引用、代码块（带复制）、图片、链接；
- 渲染 LaTeX：`$...$`、`$$...$$`、`\(...\)`、`\[...\]` 由内置 KaTeX 排版；
- 「文档」标签：浏览规范库，或临时打开任意本地 `.md`；
- 「回答」标签：把某个节点上的 Agent 回答按 Markdown 重新排版阅读（只读回放）；
- 「规范」标签：给节点选择 NODE.md、查看继承链与生效规则。

### 节点级 NODE.md 规范

节点可以选一个规范文件（如 `TUTOR.md`）。规则：

```
本节点有规范        → 用本节点的
本节点没有          → 沿主根父链向上找最近一个
一路都没有          → 没有规范
```

所以根节点选 `TUTOR.md` 后，所有后代默认都按苏格拉底式回答；子节点改选 `EXPLAIN.md` 即覆盖；子节点清除选择后又重新继承根节点。

规范库目录（首次启动会自动写入一个可编辑的 `TUTOR.md`）：

```
<CANVAS_DATA_DIR>/instructions
# 默认：~/.dsh/profiles/desktop/data/canvas/instructions
# 可用 CANVAS_INSTRUCTIONS_DIR 覆盖
```

每次提问都会把当前生效的规范带给模型，并注明"优先于会话历史中的旧规范"，因此中途换规范立即生效。

### 新增接口

```
GET  /api/instructions                 列出规范库
GET  /api/instructions/read?name=…     读正文
POST /api/instructions                 {name, content, overwrite} 导入/新建
GET  /api/nodes/:id/instruction        本节点选择 + 生效规范 + 继承链
POST /api/nodes/:id/instruction        {name} 设置；name 为空 = 清除并继承上游
```

### 新增工具

| 工具 | 作用 |
|---|---|
| `canvas_list_instructions` | 列出可用的 NODE.md |
| `canvas_read_instruction` | 读取一个规范的正文 |
| `canvas_set_node_instruction` | 给节点选择/清除规范 |

## 安装

```bash
dsh plugin --profile web add ./deepseek-ai-dsh-canvas-1.0.1.tgz
```

装完重启 DSH。插件会自动注册补丁（`dsh.bundle.patch`），不需要手改 `cordis.yml`。

## 前置条件

| 依赖 | 说明 |
|---|---|
| Node ≥ 22.19 | 用了 `import.meta.dirname` |
| `dsh-web-app` bundle | 插件只扩展 Web profile |

`better-sqlite3`、`drizzle-orm`、`zod` 会随包安装（`@canvas/core` 已内联进 `index.js`）。

### pnpm 用户注意

`better-sqlite3` 是原生模块，安装时要跑构建脚本。**pnpm 10+ 默认拦截构建脚本**，
不批准会得到：

```
ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: better-sqlite3@13.0.3
Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.
```

二选一：

```bash
pnpm approve-builds          # 交互式勾选 better-sqlite3
```

或在 `pnpm-workspace.yaml` 的 `onlyBuiltDependencies` 里加一行：

```yaml
onlyBuiltDependencies:
  better-sqlite3: true
```

npm / yarn 用户不用管（默认允许构建脚本）。

## 界面在哪

插件的本地桥（默认 `http://127.0.0.1:3399`）**同时**提供界面和 API：

| 路径 | 内容 |
|---|---|
| `/` | 画布列表 |
| `/canvas/<id>` | 画布页（同一个壳，页面自己读地址里的 id） |
| `/api/**` | 全部接口（画布 / 节点 / 规范库） |
| `/conversation/**` | 对话（SSE） |

DSH 侧栏那个画布按钮指向的就是它。**不需要**再起另外的服务。

## 数据放哪

默认 `<DSH 仓库>/data/canvas/canvas.db`，用环境变量 `CANVAS_DATA_DIR` 可以指到别处：

```powershell
$env:CANVAS_DATA_DIR = "D:\somewhere\canvas"
```

首次加载会自动跑迁移（`migrations/` 随包发布），已有库上是幂等的。

## 提供什么

**工具**（模型可调用）：

| 工具 | 作用 |
|---|---|
| `canvas_list` | 列出画布与节点 |
| `canvas_create_node` | 新建节点（不分类型） |
| `canvas_get_context` | 只读预览某节点的上下文链 |
| `canvas_open_conversation` | 为节点开会话（从父会话 fork） |
| `canvas_ask_node` | 在某节点上提问（自动带上生效的 NODE.md 规范） |
| `canvas_set_edge_role` | 主线 / 副线 |
| `canvas_list_instructions` | 列出可用的节点规范 |
| `canvas_read_instruction` | 读取一个规范的正文 |
| `canvas_set_node_instruction` | 给节点选择/清除规范 |
| `canvas_open` | 给出画布的 Web 地址 |

**HTTP 桥**（供画布 Web 界面用，只监听回环）：

```
GET  /health
GET  /conversation?nodeId=…
GET  /conversation/stream?nodeId=…   SSE
POST /conversation/open
POST /conversation/ask
POST /conversation/ack-stale
```

默认端口 3399，用 `CANVAS_BRIDGE_PORT` 改。

## 两条核心规则

1. **上下文靠会话血缘，不靠拼提示词。**
   子节点从父节点的会话 fork —— 父节点那几轮原始对话就是它的记忆。
   父会话载不回来时**直接报错**，不会偷偷新建会话再把祖先正文塞进提示词。
2. **一个节点最多一条主线入边。**
   主线决定上下文（只能有一个父亲）；副线只是视觉关联，不进上下文。

## 许可

与 DSH 主仓一致。

## 从源码跑（开发）

DSH 开发时直接加载 `src/index.ts`，此时模块目录是 `src/`，而界面产物在别处。
所以桥按三处找界面目录：

```
1. CANVAS_UI_DIR 环境变量
2. <模块目录>/ui        ← 打包形态
3. <模块目录>/../ui     ← 源码形态
```

源码形态下需要让第 3 个候选成立。最省事的做法是建一个**目录联接**指向界面产物，
这样以后重建界面桥会立刻看到新的（拷贝会过期）：

```powershell
# Windows
cmd /c mklink /J packages\extensions\canvas\ui E:\UIc\sprab\canvas-product\apps\web\out
```

```bash
# macOS / Linux
ln -s /path/to/canvas-product/apps/web/out packages/extensions/canvas/ui
```

如果不想建联接，也可以设环境变量：

```powershell
$env:CANVAS_UI_DIR = "E:\UIc\sprab\canvas-product\apps\web\out"
```

> 忘了这一步的表现：浏览器打开 `127.0.0.1:3399` 得到
> `{"error":"未知路由 GET /"}` —— 桥在跑、API 也通，只是找不到界面目录。

## 构建顺序

改了不同的东西要重建不同的产物：

| 改了什么 | 需要跑 |
|---|---|
| 界面（`apps/web`） | `pnpm --filter @canvas/web build`（产出 `out/`，联接会自动可见） |
| 后端（`packages/core`） | `pnpm --filter @canvas/core build` |
| 插件（`packages/extensions/canvas`） | `pnpm --filter @deepseek-ai/dsh-canvas bundle` |
| 要发布 | `node scripts/pack.mjs`（把 `lib/` + `out/` + `migrations/` 组装成 tgz） |
