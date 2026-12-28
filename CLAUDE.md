# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A text-file-first daily planner (Tauri 2 + Vue 3 + CodeMirror 6). The plain
`planning.txt` is the source of truth; the app renders and edits it. The
README is the user manual and the spec of the file format: read it before
touching parsing, serialization, rollover, schedules or "Suggest my day", and
keep it up to date when behaviour changes.

## Commands

```sh
pnpm install
pnpm test                                          # vitest, all src/**/__tests__/**/*.test.ts (node env)
pnpm vitest run src/core/__tests__/core.test.ts    # one file
pnpm vitest run -t "rolls over"                    # tests whose name matches
pnpm typecheck                                     # vue-tsc --noEmit
pnpm build                                         # typecheck + vite build into dist/
cargo check --manifest-path src-tauri/Cargo.toml -j 2   # Rust side (keep jobs low)
```

**Do not run the app yourself**: no `pnpm dev`, `pnpm tauri dev`, `pnpm tauri
build`, built binaries, or `scripts/smoke.mjs` / `scripts/shot.mjs` (a past run
crashed the user's machine). Verify with typecheck, unit tests, `vite build`
and `cargo check`, then give the user the commands to run and build it
(Linux/WSL and Windows commands are in the README; Windows builds go through
`scripts/build-windows.ps1`). CI (`.github/workflows/build.yml`) runs
typecheck + tests, then builds Windows and Linux installers.

## Architecture

```
src/core/     pure TS, no DOM, no Tauri: model, parse, serialize, ops, dates, duration,
              hours, stats, export, schedule, suggest, llmPlan, manualPlan (+ __tests__)
src/storage/  PlanningStore interface (store.ts), Tauri and in-memory implementations, settings
src/app/      Vue UI: workspace (tabs), per-tab state, components, CodeMirror layer in editor/
src-tauri/    Rust: file I/O with atomic write + backups, file watcher, Grok/xAI calls (grok.rs)
```

**Layering rule**: `src/core` and `src/app` never import Tauri. Everything
native goes through `PlanningStore`/`StoreFactory` (`src/storage/store.ts`),
`SettingsBackend` (`src/storage/settings.ts`) and the `platform` shim
(`src/app/platform.ts`, which is `null`-able per feature, e.g. `platform.grok`
is desktop only). `src/main.ts` picks the Tauri backends or, under plain
`vite`, the in-memory store + localStorage. A hosted web version is a planned
target, so keep this split.

**Round-trip guarantee**: `parseDocument` (`core/parse.ts`) turns the text into
a `Document` (`core/model.ts`: preamble, backlog, weeks → days → lines). Every
line read from disk keeps its `raw` string, and `serializeDocument`
(`core/serialize.ts`) re-emits `raw` when it is non-null, so untouched lines are
byte-for-byte identical. An operation that changes a line must set `raw = null`
(the line is then written in canonical form via `taskLine`/`canonicalBody`).
Ids are in-memory only (`core/ids.ts`: FNV hash of path + content, stable across
re-parses) and are never written to the file. `src/core/__tests__/fixture.ts`
holds an invented file in an irregular hand-written style for round-trip tests.

**Two ways the text changes** (`src/app/state.ts`, one `TabState` per tab):
- `mutate(tab, fn)`: run an `ops.*` function on `tab.doc`, re-serialize, push
  undo, autosave. All View-mode and menu actions go through this.
- `setText(tab, text)`: Text mode (CodeMirror) hands over raw text, which is
  re-parsed into `tab.doc`; typing bursts share one undo step.
Both end in `scheduleSave` (300 ms), and the Rust side writes atomically, keeps
`.bak` and daily snapshots. Self-writes are recognised by SHA-256 hashes
(`knownHashes`; the TS `sha256Hex` must match Rust's), external changes while
dirty set `tab.conflict` (ConflictBanner).

**Text mode** (`src/app/editor/`): `planner.ts` is a framework-free CodeMirror
state field that re-analyses the text on each change (`rows.ts`: one Row per
line, mapped to `tab.doc` ids via `lineMap` when the text equals the
serialization) and draws decorations, header widgets and the gutter checkboxes
(`gutters.ts`). `TextMode.vue` hosts it; `editorBridge.ts` exposes editor
commands (cut/copy/paste…) to the right-click menu without CodeMirror coupling.

**Suggest my day** is display only, never written to the planning file.
`core/suggest.ts` is the one layout engine (fixed `@time` tasks, Done first,
open tasks from now, splits only at interruptions, overflow → "Remaining").
Grok (`core/llmPlan.ts`, `app/grok.ts`, `src-tauri/src/grok.rs`) only returns an
order (`T1…Tn` refs) plus unscheduled tasks and a summary; times always come
from `suggestDay`. The API key lives in the OS keychain and all xAI calls are
made in Rust, so the key never reaches the webview. Hand edits on the timeline
(`core/manualPlan.ts`, `app/manualPlan.ts`) are stored per file and day in the
app settings, not in the file.

**Scope of a suggestion** (`src/app/planDay.ts`): `planDay(tab, date)` is the
single source of the tasks a suggestion works on — the active file's day, or
with `settings.suggestScope = "all"` and several files open, every open
file's day merged in tab order. Merged tasks are copies whose ids are
prefixed with a hash of their file's path (ids are only unique per file), and
`owners` maps them back to their tab and real task. Grok's cache and the
hand-made layouts are keyed by `planKey` (the file path, or `*all*`).

**Schedules**: recurring events live in a sibling `x.schedules.txt`
(`core/schedule.ts`, `app/schedules.ts`) and, unlike suggestions, are written
into the planning file: at the top of the day that becomes today, once per
(file, day) (`settings.schedulesApplied`), so a deleted event is not re-added.

## Product decisions to respect

- Statuses are To Do / In Progress / In Progress Today Done / Done / Cancelled
  (`Status` in `core/model.ts`); one optional duration per task.
- Optional priority ` - P1` … ` - P5` after the title (`Task.priority`, null =
  not written; `priorityOf` gives the effective value, P5 by default). The
  local layout orders open tasks by it; Grok gets it as a strong hint only.
- Rollover goes to the next working day from the Working hours setting; In
  Progress tasks stay and a duration-less To Do copy moves (see README).
- Standard Ctrl shortcuts, not vim-style. English UI.
- Look: one-course.com "glass" light style (quad palette, ink text, Karla /
  Montserrat / Fraunces bundled in `src/app/styles/`). No black surfaces; bulk
  actions live only in the right-click menu.
- Never create git commits; leave changes for the user to review.
