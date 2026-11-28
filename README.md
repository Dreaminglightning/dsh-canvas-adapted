# dsh-canvas — adapted build (1.0.1)

A canvas plugin for [DeepSeek Harness](https://github.com/deepseek-ai) that makes **every node a conversation position**. Dialogue branches across a spatial map instead of piling up in one linear transcript: the mainline edge decides what the model can see, a sideline edge only links two nodes together.

This repository is an **adapted build** of `@deepseek-ai/dsh-canvas` 0.2.3, retargeted at Harness Desktop 0.2.2-rc.1. See [NOTICE.md](NOTICE.md) for what the adaptation changed and for the licensing status.

---

## Why

A chat log answers "what was said next". It does not answer "what is this problem made of". Once a study session grows past a few turns, the structure lives only in the reader's head: which question branched off which, which explanation came from which source, where the reasoning actually changed direction.

Putting the conversation on a canvas makes that structure an object you can point at — and, more usefully, an object the model can read. Because a node carries its own position, the plugin can decide context **by geometry** rather than by recency: an answer inherits its ancestor chain, not "the last twenty messages".

## How it works

**Node = conversation position.** A node is not a sticky note. It binds a session, and sessions fork from a parent node, so the topology of the canvas *is* the topology of the dialogue.

**Mainline and sideline.** An edge carries a role. Mainline edges carry context; sideline edges only record association. An explicit uniqueness constraint allows at most one mainline incoming edge per node, which is what keeps "where does this node continue from" answerable by a single lookup.

**Context = the ancestor chain.** Resolved along mainline edges upward, plus the node itself. If the parent has already been talked to, the child continues that conversation; if it has not, only its text is taken. Siblings, sideline sources and descendants never enter the context.

**Instructions resolve per node.** A node may select a `NODE.md` (for example `TUTOR.md`). Resolution walks down from the node, not from a global setting:

| Case | Effective instruction |
|---|---|
| The node has one | use it |
| The node has none | nearest one up the mainline parent chain |
| None anywhere | none enabled |

Changing a child's selection overrides the root; clearing it re-inherits. The resolved text is injected as a block before **each** turn, marked as taking precedence over any older instruction still sitting in the conversation history — so switching mid-session takes effect on the next question, without rewriting past answers.

This is what lets one model behave as a plain assistant in one branch and as a Socratic tutor in another, with no prompt editing.

**The model can write to the canvas.** The plugin registers ten tools with the host, covering read, write, conversation, instruction and entry: list canvases and nodes, create nodes, read node context, open or switch a node's session, ask on a node, set an edge role, list / read / assign instructions. The learner builds the skeleton of a problem; the model fills in the blanks, and its answers land back on the canvas rather than scrolling away.

**Storage.** Canvas structure, edge roles, session relations and node-level instruction paths are persisted in SQLite (better-sqlite3 with Drizzle ORM and versioned migration scripts); the front end reads and writes through the plugin's HTTP API and holds no authoritative state. Sessions are append-only, so a canvas is never silently rebuilt — changing an upstream node raises a "context may be stale" hint and leaves the decision to rebuild to the user.

**Reader.** Long answers and formulas are rendered in a side panel with an offline Markdown renderer and KaTeX (woff2 fonts bundled, no network calls).

## Install

Requires Node.js ≥ 22.19 and Harness Desktop 0.2.2-rc.1. Quit Harness completely first, including the tray icon.

Install straight from this repository:

```
dsh plugin --profile desktop add github:Dreaminglightning/deepseek-ai-dsh-canvas-1.0.1
```

If `dsh` is not on your `PATH`, replace it with the CLI shipped inside Harness: `<Harness install dir>\resources\runtime\cli\bin\dsh.cmd`.

Installing from the repository pulls dependencies on first run, and `better-sqlite3` is a native module — on a machine without build tools, download the tarball and install it by path instead:

```
dsh plugin --profile desktop add "C:\path\to\deepseek-ai-dsh-canvas-1.0.1.tgz"
```

Installing over an older version upgrades in place; existing canvas data is kept. Restart Harness afterwards. The sidebar should show a **画布** (Canvas) entry.

Uninstall:

```powershell
dsh plugin --profile desktop remove @deepseek-ai/dsh-canvas
```

Full instructions, including how to verify the install and how to roll back, are in [docs/安装说明.md](docs/安装说明.md) (Chinese).

## Repository layout

| Path | Contents |
|---|---|
| `index.js` | host half: tools, HTTP API, SQLite access, instruction resolution |
| `client.js` | client half: mount point and sidebar entry |
| `ui/` | canvas page, MD reader, KaTeX assets |
| `migrations/` | versioned SQLite migrations, applied on startup |
| `cordis.patch.yml` | bundle patch applied when Harness boots |
| `docs/` | install, usage and release notes (Chinese); upstream README |

## Status and known limitations

- Instructions are re-injected on every turn (a typical `TUTOR.md` is around 500 characters), which costs context on long branches.
- Answers in the reader are read-only playback; they cannot be edited from the panel.
- KaTeX ships woff2 fonts only; there is no code syntax highlighting.
- Sessions created before the workspace-path fix cannot be migrated and must be rebuilt.
- Instruction granularity is fixed: one `TUTOR.md` gives every learner the same pace, regardless of level. This is the main open design question, not a bug.

## Documentation

- [docs/画布插件使用说明.md](docs/画布插件使用说明.md) — day-to-day usage (Chinese)
- [docs/安装说明.md](docs/安装说明.md) — install, upgrade, rollback (Chinese)
- [docs/更新说明-1.0.1.md](docs/更新说明-1.0.1.md) — what 1.0.1 changed, with API notes (Chinese)
- [docs/README.upstream.md](docs/README.upstream.md) — README shipped with the base package

## License

No license file was included in the upstream package, so no license is asserted here. Rights to the original plugin belong to its authors; this repository distributes an adapted build for academic use only. If you are the rights holder and want this taken down or re-licensed, open an issue.
