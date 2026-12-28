# Daily Planner

A text-file-first daily planner with Jira-like ergonomics. The source of
truth is a plain `planning.txt` you can read and edit anywhere; the app
(Tauri 2 + Vue 3) renders it, lets you add / finish / move tasks with one
click or one shortcut, rolls unfinished work to the next working day,
starts new weeks, and exports to CSV / XLSX. Several files can be open at
once, one tab each.

## The file format

```
Backlog

- OPS-17: Cleanup old test servers - 1h
- Order chairs ?

Week 14/09/26

Monday

- APP: Daily + Sprint plan - 1h
- OPS-42: Renew certificates - 30min  // Done

- WEB-8: Implement dark mode - P1 - 2h  // In Progress
- WEB: Meeting with Alice @16:00 - 1h

Tuesday

- DOC-19: Translate user guide chapter 5 - 1h  // Cancelled

Week 07/09/26
...
```

| Line | Meaning |
|---|---|
| `Backlog` | Backlog section (kept at the top). |
| `Week DD/MM/YY` | Week header, date of its Monday. Newest week first. |
| `Monday` … `Sunday` | Day header. The date is derived from the week header. |
| `- …` | A task. |
| blank line | Group separator inside a day (project groups). |
| anything else | Free text, kept verbatim and shown muted. |

Task line: `- {KEY: }{title}{ @HH:MM}{ - P1}{ - duration}{  // Status}`

- **Key / project**: `OPS-42:` gives project `OPS` and key `OPS-42`;
  `APP:` gives project `APP` only. With a Jira base URL in Settings, keys
  become links.
- **Duration** (optional): trailing ` - 1h`, `1h30`, `30min`, `45 min`,
  `1.5h`. The app writes `2h`, `1h30`, `30min`.
- **Priority** (optional): ` - P1` … ` - P5` after the title, before or
  after the duration (`Report - P1 - 2h` and `Report - 2h - P1` are the
  same; `p1` works too). P1 is the most important; a task without one counts
  as **P5**. Only a dash segment counts: `Fix P1 bug` has no priority. The app
  writes `title - P1 - 2h`. Set it from the right-click menu (Priority ›) or
  with `Alt+1` … `Alt+5`, `Alt+0` to remove it (on the checked lines, else
  the current one; pressing the same level again removes it). P1–P4 show as a
  coloured chip.
- **Anchor** (optional): `@16:00`, `@16h`, `@16h30`, `at 16:00` anywhere in
  the title (the duration may come before or after it: `Daily @9h30 - 15min`
  and `Daily - 15min @9h30` are the same) → shown as a time chip and in today's anchors line.
- **Status**: no suffix = To Do; `// In Progress`, `// Done`, `// Cancelled`,
  and `// In Progress Today Done` (short forms accepted: `// iptd`,
  `// ip today done`, `// today done`, `// done today`): still in progress,
  but today's share is done — it counts as done for the day and rolls over
  like In Progress (`Ctrl+Shift+D`, or right-click → Mark in progress ·
  today done).

Lines the app did not touch are written back byte-for-byte. Lines it did
touch are rewritten in the canonical form above.

## Using it

The app has three modes, switched with the **Text | View | Schedules** pill
in the top row (`Ctrl+E` toggles Text / View, `Ctrl+Shift+S` opens
Schedules; the last one used is remembered). The top row also holds the file
tabs and, on desktop, the window buttons: the native title bar is turned off
(like Notepad), empty parts of the row drag the window and a double-click
maximizes it.

- **Text mode** is the file itself in an editor: select, cut, copy and
  paste text between days like in any editor (`Ctrl+X/C/V`, right-click),
  `Alt+↑/↓` moves a line, `Ctrl+F` finds. Week and day headers are shown
  large, `// Status` suffixes as pills, keys as links (`Ctrl+click` opens
  Jira when a base URL is set in Settings). `Ctrl+N` starts a new line at
  the end of today. The right column is the same day tile as in View
  mode, for today: planned / done, **Suggest my day** and the scrolling
  timeline of the day.
- **View mode** shows one day (today by default, `‹ ›` to browse) as a
  list grouped like the file's blank-line groups, then the backlog; the
  right column shows the day's timeline with anchored tasks and Suggest my
  day. Click selects, double-click or `Enter` edits the whole line (typing
  `// done`, `// in progress`, `// cancelled` sets the status), the circle
  toggles Done, `Space` cycles the status, `Delete` deletes.
- **Checkboxes**: every task line has a square checkbox (the editor's left
  gutter, or the list rows); a group checkbox ticks a whole blank-line
  group. `Ctrl+Space` ticks the current line, `Esc` unticks all, `Ctrl+A`
  ticks every task shown in View mode. The status bar shows how many are
  ticked.
- **Right-click** opens a Windows-style menu: text commands (Undo, Cut,
  Copy, Paste, Delete, Select all), then the actions for the checked
  lines — or the line under the pointer when nothing is checked: Mark
  done, Mark in progress, Priority › (P1…P5, none), Move to › (today, tomorrow, next Monday, backlog,
  pick a day…), Roll to the next working day, Send to backlog, Delete,
  Uncheck all. `Ctrl+D` / `Ctrl+I` / `Ctrl+Shift+X` and `Ctrl+M` apply to
  the checked lines too.
- **Drag**: drag checked lines by their checkbox (Text mode: drop on a day
  header or on Backlog; View mode: drop on the day chips that appear).
- **Roll over**: today and past days with open tasks show
  `Roll over N → Tue 15` (`Ctrl+R`). Target: the next working day
  (configurable in Settings); on Friday a second button offers Saturday.
  To Do tasks move. In Progress (and In Progress Today Done) tasks stay on their
  day — their duration is the time worked that day — and a copy without
  duration, To Do (no `// In Progress` tag: it is not started yet on the new
  day), goes to the target day. Done / Cancelled stay. Marking a
  copy Done also marks its earlier In Progress copies Done, so the file keeps
  the trace (2h Monday, 3h Tuesday, 1h Wednesday). Copies are matched by key
  (`WEB-8`), else by project + title.
- **Schedules mode** edits the recurring events, kept in a text file next to
  the planning file (`planning.txt` → `planning.schedules.txt`, created with
  a commented example). One event per line — `@time` required, duration
  optional, the last ` - ` part lists the days (none = every day):

  ```
  APP: Daily - 15min @9:15 - Monday / Tuesday / Wednesday / Thursday / Friday
  Lunch @12:30 - 1h - Weekdays
  Sport @18:00 - 1h - Tue, Thu
  ```

  Days: full or short names separated by `/` or `,`, ranges `Mon-Fri`,
  `Weekdays`, `Weekends`, `Daily`. Each line shows its Mon…Sun strip; bad
  lines are tinted red with the reason. The right column shows the week.
  Each day, when it becomes today (on start, or at midnight), its events are
  written at the **top of today** as ordinary task lines, sorted by time
  (`- APP: Daily @9:15 - 15min`), once: an event you delete is not added
  back, and one already there (same key, else same project + title) is not
  duplicated. Events added in the Schedules tab that happen today are added
  when you leave the tab.
- **Working hours** (Settings): ranges per weekday, e.g.
  `9:00-12:30, 13:30-18:00`; empty = day off. Days with hours are the
  working days used by roll over.
- **Suggest my day** (`Ctrl+J`, again to clear) lays the day out on the
  working hours, on the day timeline (both modes): tasks with an `@time` stay put, Done tasks fill the day from its
  start in file order. In Progress tasks are already started: on today each
  is taken as half done at the current time — one block of its whole duration
  around now, its edges on the 15-min grid (1h at 11:07 → 10:30-11:30) — and
  several run in parallel; on another day they are laid out with the To Do
  tasks. To Do tasks start at the current time or later, once the In Progress
  ones end, by priority (P1 first, no priority = P5) and in file order within a priority, a task without a
  duration counts 30 min, and each task gets exactly its duration. To Do tasks
  start at the current time rounded up to 5 min. A task is split only where a
  break or a fixed task interrupts it, and never into a piece under 15 min,
  neither on the timeline nor in Remaining. The times stay fixed once the
  plan is made: switch Suggest off and on (or **Ask again** with Grok) to
  re-plan from the current time. Nothing is planned after the working hours: what does not
  fit (and every task after it) goes to the **Remaining** tray under the
  timeline, so the lowest priorities are the ones left over. You can still
  drag tasks into the evening yourself. In View mode
  the list becomes a time-ordered agenda (time column, free gaps, breaks,
  a "now" divider) and the timeline scrolls at a readable scale (1h =
  64 px). When the day is not in the file, or has no tasks, it says so and
  offers **Add this week** / **Roll over N from …**. It is **display only**
  — nothing is written to the file — and follows your edits live.
- **This file | All files**: with several files open, a switch under the
  Suggest button picks what Suggest my day lays out — the day of the active
  file, or the same day of every open file merged on one timeline (in tab
  order, so priorities apply across files). Tasks of another file carry a
  small file badge (`perso`), and the day's planned / done totals cover every
  file. In View mode their rows let you change their status or text (it goes
  to their own file); checking, moving and dragging them is done from their
  own tab. The choice is remembered; Grok answers and layouts adjusted by hand
  are kept separately for each choice.
- **Suggest my day with Grok** (optional, desktop): in Settings, paste an
  xAI API key and **Save** it (it goes to the system keychain — Windows
  Credential Manager / Secret Service — never to the settings file; **Change
  key** replaces it, **Remove key** deletes it), press **Test** — it checks
  the key, lists the models of the account, then sends a tiny request to the
  chosen model and shows how long it took — and pick a model, optionally a **Reasoning effort**
  (sent as `reasoning_effort`; not every model accepts every value — Test
  says so, and reports the reasoning tokens used), add free-text planning
  preferences if you like, and turn **Use Grok** on. Each click on
  Suggest my day then sends that day's tasks (key, project, title,
  priority, duration, status, fixed time, and with All files the file name), the working hours, the current time and
  the preferences, plus the working minutes left (`available_minutes`), to
  `api.x.ai`, and nothing else. It asks for an **order**, not a timetable:

  ```json
  { "order": [ "T3", "T1", "T4" ],
    "unscheduled": [ { "ref": "T7", "reason": "…" } ],
    "summary": "one or two sentences" }
  ```

  Tasks are named `T1…Tn` in the request. Grok is asked to follow the
  priorities (P1 first) and may break them only when your preferences or a
  clear reason call for it, saying why in its summary. Grok decides the order, which
  tasks to leave for another day (with a reason, shown on their Remaining
  card) and the summary. The app sets the times with the same engine as the
  local layout. That way a task always gets exactly its duration, In Progress tasks sit
  around now, To Do tasks never sit before now, nothing overlaps a fixed task, and a task is split
  only where something interrupts it. The times are counted from the moment
  Grok was asked and stay fixed; unknown or repeated refs are ignored. Editing the day
  afterwards keeps Grok's order (marked *outdated*; **Ask again** to
  refresh); a failed call shows the error and the local layout. While waiting, the
  button counts the seconds; the request gives up after 2 minutes. Under
  Grok's summary, a small line tells where the time went ("answered in 48 s
  · 3,900 reasoning tokens · 1,250 in / 420 out · model"); the ✕ closes the
  note and that line.
- **Adjust the layout by hand** (on the timeline, while Suggest my day is
  on): click a block to select it (`Ctrl`/`Shift`+click for several, `Esc`
  or a click on the empty grid to clear), drag to move it in 15-min steps,
  drag its bottom edge to change its length (what you cut goes to
  **Remaining**). Drop a block on top of another and both run in parallel,
  side by side. Drop a block on **Remaining** to take it off the day, and
  drag a Remaining card onto the grid to place it. Tasks with an `@time`
  don't move. The first change freezes the layout shown (Grok's or the
  local one) as **Your layout**. It's kept per planning file and day in the
  app settings (it survives a restart; the last 14 days are kept), never in
  the file. Tasks added to the day afterwards wait in Remaining. **Clear**
  only hides it, **Reset** drops it, and a new answer from Grok replaces it.
- **New week**: `+` menu next to the file tabs, or `Ctrl+Shift+N`. Inserts
  the current week if missing, otherwise the week after the newest one,
  with all seven day headers.
- **Files**: `Ctrl+O` open, `Ctrl+T` new, `Ctrl+W` close, `Ctrl+Tab` /
  `Ctrl+1…9` switch. Open files and the active tab are remembered.
- **Export**: `Ctrl+Shift+E`. CSV or XLSX (sheets `tasks` + `summary`),
  active file or all open files.
- Press `?` in the app for the full shortcut list.

Files are saved automatically (300 ms after a change) with an atomic
write. The previous version goes to `planning.txt.bak`, and a daily
snapshot to `backups/planning-YYYY-MM-DD.txt` (last 30 kept). If the file
changes on disk while the app has unsaved edits, a banner lets you reload
or keep yours. The default file is `~/planning/planning.txt`
(`%USERPROFILE%\planning\planning.txt` on Windows).

The look follows one-course.com in its "glass" variant: soft blobs of the
four quad colours behind frosted white panels, ink text, dark-blue pill
buttons, the rosette logo; Karla for text, Montserrat for headings,
Fraunces for accents (fonts are bundled, no network needed).

## Development

```sh
pnpm install
pnpm test            # vitest: parser round-trip, every operation, export
pnpm typecheck       # vue-tsc
pnpm build           # typecheck + production build of the UI into dist/
pnpm dev             # UI in a browser, in-memory files (no Tauri)
pnpm tauri dev       # the desktop app (needs Rust + WebKitGTK on Linux)
node scripts/smoke.mjs   # browser smoke test against a running `pnpm dev` (needs Playwright's chromium)
node scripts/shot.mjs    # screenshots (text / view, wide / narrow) with a sample file
```

## Building executables

**Linux / WSL** (Ubuntu 22.04 needs `libwebkit2gtk-4.1-dev libgtk-3-dev
librsvg2-dev patchelf`):

```sh
pnpm install
APPIMAGE_EXTRACT_AND_RUN=1 pnpm tauri build --bundles deb,appimage
# binary:     src-tauri/target/release/one-course-daily-planner
# installers: src-tauri/target/release/bundle/deb/*.deb, bundle/appimage/*.AppImage
```

Under WSL the binary runs through WSLg. `--no-bundle` builds only the
binary; drop `appimage` from `--bundles` if the AppImage tooling fails.

**Windows** (Rust MSVC toolchain, Visual Studio Build Tools, Node.js
(npx); WebView2 ships with Windows 10/11). From Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File \\wsl.localhost\Ubuntu\home\<you>\one-course-daily-planner\scripts\build-windows.ps1
```

The script copies the sources to `%USERPROFILE%\dev\one-course-daily-planner`
(building from `\\wsl.localhost` is slow and breaks native modules), runs
`pnpm install` and `pnpm tauri build`, and prints the paths of the `.msi`
and `-setup.exe` in `src-tauri\target\release\bundle\`.

GitHub Actions (`.github/workflows/build.yml`) also builds Windows and
Linux installers on every push and attaches them as artifacts; a `v*` tag
produces a draft release.

## Layout

```
src/core/       pure TypeScript: model, parse, serialize, ops, stats, export (+ tests)
src/storage/    PlanningStore interface; Tauri and in-memory implementations; settings
src/app/        Vue: workspace (tabs), per-tab state (undo, autosave, conflicts), components
src-tauri/      Rust: atomic writes, backups, file watcher (notify), plugins
```

`src/core` and `src/app` never import Tauri directly, so the same UI can
later be served as a website with an HTTP-backed `PlanningStore`.

## License

The code is under the MIT license: see [`LICENSE`](LICENSE). Two things are
not covered by it:

- **Fonts**: Karla, Montserrat and Fraunces (`src/app/styles/fonts/`) are
  under the SIL Open Font License 1.1; the `OFL-*.txt` files next to them hold
  their copyright notices and the license.
- **Name and logo**: the "One Course" name and the rosette logo
  (`src/app/assets/logo-mark.svg`, `src-tauri/icons/`) are not licensed. If
  you publish your own version, please use another name and icon.
