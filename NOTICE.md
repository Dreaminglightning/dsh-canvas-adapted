# NOTICE — provenance and licensing

## What this repository is

An **adapted build** of the npm package `@deepseek-ai/dsh-canvas`, version 1.0.1, prepared for DeepSeek Harness Desktop 0.2.2-rc.1.

| Item | Value |
|---|---|
| Package name | `@deepseek-ai/dsh-canvas` |
| Version | 1.0.1 |
| Baseline | `@deepseek-ai/dsh-canvas` 0.2.3 |
| Target host | Harness Desktop 0.2.2-rc.1 |
| Distribution artifact | `deepseek-ai-dsh-canvas-1.0.1.tgz`, MD5 `6f848a0cef5765b2741710a18ba09965` |
| Package size | 85 files, ~2.1 MB unpacked |
| Runtime dependencies | `better-sqlite3`, `drizzle-orm` |
| Peer dependencies | `@deepseek-ai/cordis`, `@deepseek-ai/dsh-tools`, `zod` |

The package as distributed contains no `LICENSE` file, no `repository` field and no author metadata. Nothing in this repository grants or implies a license to the original work.

## What the adaptation added

Relative to the 0.2.3 baseline, version 1.0.1 adds:

- **Sidebar Markdown reader** — renders long answers and documents with an offline Markdown renderer, and typesets formulas with KaTeX 0.16.22 (woff2 fonts bundled, no network access).
- **Node-level instructions** — `nodes.instruction_path` (migration `0012_node_instruction.sql`, additive only: no table rebuild), an instruction library under `<CANVAS_DATA_DIR>/instructions` with a default editable `TUTOR.md`, and REST endpoints for listing, reading and assigning instructions.
- **Instruction resolution and injection** — effective instruction = node → nearest ancestor on the mainline chain → none; injected as a block before each turn and marked as taking precedence over older instructions in the conversation history.

The build also carries compatibility fixes recorded during the project, notably:

- `@deepseek-ai/dsh-tools` and `zod` moved from `dependencies` to `peerDependencies`, so a package manager cannot hoist a second copy and shadow the host's instances (which crashes startup).
- An `error` listener on the child process that launches the canvas web service, so a missing binary degrades silently instead of killing the host.
- Session creation prefers the workspace id over `process.cwd()`, so sessions attach to the workspace and appear in the host sidebar.
- UI copy revised for register (string replacements only, no logic changes).

## Licensing status

- Rights to `@deepseek-ai/dsh-canvas` belong to its original authors. This repository redistributes a modified build for **academic, non-commercial use** in a course project, with attribution, and asserts no rights of its own.
- If you are a rights holder and object to this distribution, open an issue and the repository will be made private or removed.
- Anyone reusing this code should treat it as **unlicensed**: without an explicit grant, default copyright applies and no permission to redistribute is implied.
- Bundled third-party assets (KaTeX) retain their own licenses; see `ui/` for the files as shipped.

## Not included

The course materials used to evaluate the plugin — trial recordings, participant feedback and screenshots — are not part of this repository.
