/**
 * CodeMirror 6 planner layer (framework-free): a state field that re-parses the
 * editor text on every change and derives the line decorations (headings,
 * task spans, status pills, checked tint, drop targets), the header widgets
 * (totals, TODAY badge, Roll-over pills) and the keymap.
 *
 * The host (TextMode.vue) talks to it through the `plannerHandlers` facet and
 * the `setPlannerCtx` effect; it never needs to know the line layout.
 */
import { Annotation, type EditorState, type Extension, Facet, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, type KeyBinding, WidgetType, keymap } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { isTask, type Document } from "@/core/model";
import { addDays, formatDayLabel } from "@/core/dates";
import { rollableTasksOf, rolloverTargets } from "@/core/ops";
import { dayTotals, fmtMinutes, totalsOf, weekTotals } from "@/core/stats";
import { analyse, taskSpans, weekDateSpan, type Analysis, type Row } from "./rows";

// ---------- host contract ----------

export interface PlannerHandlers {
  /** The user edited the text (not called for `external` transactions). */
  onText(text: string): void;
  /** The main cursor moved: id of the task on its line, or null. */
  onCursorTask(id: string | null): void;
  /** Tick / untick tasks (`on` omitted = toggle each). */
  toggleCheck(ids: string[], on?: boolean): void;
  /** Pointer down on the checkbox of a checked line: drag all checked lines. */
  dragChecked(e: PointerEvent): void;
  rollover(date: string, to: string): void;
  openKey(key: string): void;
  contextMenu(e: MouseEvent, taskId: string | null): void;
}

export const plannerHandlers = Facet.define<PlannerHandlers, PlannerHandlers | null>({
  combine: (v) => v[0] ?? null,
});

/** Mark on transactions that mirror a change made outside the editor (action, undo, reload). */
export const external = Annotation.define<boolean>();

export interface PlannerCtx {
  checked: ReadonlySet<string>;
  today: string;
  workingDays: readonly number[];
  /** Drop target currently hovered during a drag ("backlog" or a date). */
  dropOver: string | null;
  /** Issue keys are links (a Jira base URL is set). */
  linkable: boolean;
}

export const setPlannerCtx = StateEffect.define<Partial<PlannerCtx>>();

/**
 * The tab's Document for the editor text (send it with external changes and
 * whenever `tab.doc` is replaced): its ids win over a local re-parse.
 */
export const setPlannerDoc = StateEffect.define<Document>();

const DEFAULT_CTX: PlannerCtx = {
  checked: new Set(),
  today: "",
  workingDays: [0, 1, 2, 3, 4],
  dropOver: null,
  linkable: false,
};

export interface PlannerState {
  a: Analysis;
  ctx: PlannerCtx;
  deco: DecorationSet;
}

// ---------- widgets ----------

class MetaWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly badge: string | null,
    readonly cls: string,
  ) {
    super();
  }
  override eq(o: MetaWidget): boolean {
    return o.text === this.text && o.badge === this.badge && o.cls === this.cls;
  }
  toDOM(): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = `cm-p-metaw ${this.cls}`;
    if (this.badge) {
      const b = document.createElement("span");
      b.className = "cm-p-badge";
      b.textContent = this.badge;
      wrap.appendChild(b);
    }
    if (this.text) {
      const m = document.createElement("span");
      m.className = "cm-p-meta";
      m.textContent = this.text;
      wrap.appendChild(m);
    }
    return wrap;
  }
}

class RollWidget extends WidgetType {
  constructor(
    readonly date: string,
    readonly count: number,
    readonly targets: readonly string[],
  ) {
    super();
  }
  override eq(o: RollWidget): boolean {
    return o.date === this.date && o.count === this.count && o.targets.join() === this.targets.join();
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "cm-p-roll";
    this.targets.forEach((to, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = i === 0 ? "cm-p-rollb" : "cm-p-rollb alt";
      const short = formatDayLabel(to).split(" ").slice(0, 2).join(" ");
      b.textContent = i === 0 ? `Roll over ${this.count} → ${short}` : `or → ${short}`;
      b.title = `Move the ${this.count} open task${this.count === 1 ? "" : "s"} of this day to ${formatDayLabel(to)}`;
      b.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.state.facet(plannerHandlers)?.rollover(this.date, to);
      });
      wrap.appendChild(b);
    });
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

// ---------- decorations ----------

function dayMonth(iso: string): string {
  return formatDayLabel(iso).split(" ").slice(1).join(" ");
}

function plural(n: number, w: string): string {
  return `${n} ${w}${n === 1 ? "" : "s"}`;
}

function weekRange(monday: string): string {
  const [d1, m1] = dayMonth(monday).split(" ");
  const [d2, m2] = dayMonth(addDays(monday, 6)).split(" ");
  return m1 === m2 ? `${d1} – ${d2} ${m2}` : `${d1} ${m1} – ${d2} ${m2}`;
}

function lineDeco(cls: string, attrs?: Record<string, string>): Decoration {
  return Decoration.line(attrs ? { class: cls, attributes: attrs } : { class: cls });
}

function build(state: EditorState, a: Analysis, ctx: PlannerCtx): DecorationSet {
  const doc = state.doc;
  const out: Range<Decoration>[] = [];
  const n = Math.min(a.rows.length, doc.lines);
  const isChecked = (r: Row | undefined) => !!r?.task && ctx.checked.has(r.task.id);

  for (let i = 0; i < n; i++) {
    const r = a.rows[i]!;
    const line = doc.line(i + 1);
    const k = r.info.kind;

    if (k === "task" && r.task) {
      const t = r.task;
      let cls = `cm-p-task cm-p-st-${t.status}`;
      if (isChecked(r)) {
        cls += " cm-p-checked";
        if (!isChecked(a.rows[i - 1])) cls += " cm-p-chk-first";
        if (!isChecked(a.rows[i + 1])) cls += " cm-p-chk-last";
      }
      out.push(lineDeco(cls).range(line.from));
      const { spans } = taskSpans(line.text);
      for (const s of spans) {
        if (s.to <= s.from) continue;
        const attrs = s.cls === "cm-p-key" && ctx.linkable ? { ...s.attrs, title: "Ctrl+click to open in Jira" } : s.attrs;
        const cls2 = s.cls === "cm-p-key" && ctx.linkable ? "cm-p-key cm-p-link" : s.cls;
        out.push(Decoration.mark(attrs ? { class: cls2, attributes: attrs } : { class: cls2 }).range(line.from + s.from, line.from + s.to));
      }
    } else if (k === "backlog") {
      const items = a.doc.backlog?.items ?? [];
      const t = totalsOf(items);
      const meta = t.count ? `${plural(t.count, "task")}${t.planned ? ` · ${fmtMinutes(t.planned)}` : ""}` : "empty";
      out.push(lineDeco(`cm-p-h cm-p-backlog${ctx.dropOver === "backlog" ? " cm-p-drop" : ""}`, { "data-drop": "backlog" }).range(line.from));
      out.push(Decoration.widget({ widget: new MetaWidget(meta, null, ""), side: 1 }).range(line.to));
    } else if (k === "week" && r.week) {
      const w = r.week;
      const t = weekTotals(w);
      const parts = [weekRange(w.monday), plural(t.count, "task")];
      if (t.planned) parts.push(fmtMinutes(t.planned));
      if (t.doneCount) parts.push(`${t.doneCount} done`);
      out.push(lineDeco("cm-p-h cm-p-week").range(line.from));
      const ds = weekDateSpan(line.text);
      if (ds && ds.to > ds.from) out.push(Decoration.mark({ class: ds.cls }).range(line.from + ds.from, line.from + ds.to));
      out.push(Decoration.widget({ widget: new MetaWidget(parts.join(" · "), null, ""), side: 1 }).range(line.to));
    } else if (k === "day" && r.day) {
      const d = r.day;
      const t = dayTotals(d);
      const hasTasks = d.items.some(isTask);
      const today = ctx.today;
      const when = !today ? "" : d.date < today ? " cm-p-past" : d.date === today ? " cm-p-today" : " cm-p-future";
      const drop = ctx.dropOver === d.date ? " cm-p-drop" : "";
      out.push(lineDeco(`cm-p-h cm-p-day${when}${hasTasks ? "" : " cm-p-empty"}${drop}`, { "data-drop": d.date }).range(line.from));
      let meta: MetaWidget;
      if (d.date === today) {
        const txt = hasTasks ? `${fmtMinutes(t.planned)} planned · ${fmtMinutes(t.done)} done` : "nothing planned yet";
        meta = new MetaWidget(txt, `Today · ${dayMonth(d.date)}`, "is-today");
      } else if (!hasTasks) {
        meta = new MetaWidget(`${dayMonth(d.date)} · empty`, null, "is-empty");
      } else if (today && d.date < today) {
        meta = new MetaWidget(`${dayMonth(d.date)} · ${t.doneCount}/${t.count} done`, null, "");
      } else {
        const bits = [dayMonth(d.date), plural(t.count, "task")];
        if (t.planned) bits.push(fmtMinutes(t.planned));
        meta = new MetaWidget(bits.join(" · "), null, "");
      }
      out.push(Decoration.widget({ widget: meta, side: 1 }).range(line.to));
      const open = d.items.some((l) => isTask(l) && (l.status === "todo" || l.status === "inprogress" || l.status === "todaydone"));
      if (open && today && d.date <= today) {
        const rollable = rollableTasksOf(a.doc, d).length;
        if (rollable > 0) {
          const targets = rolloverTargets(d.date, [...ctx.workingDays]);
          out.push(Decoration.widget({ widget: new RollWidget(d.date, rollable, targets), side: 2 }).range(line.to));
        }
      }
    } else if (k === "blank") {
      out.push(lineDeco("cm-p-blank").range(line.from));
    } else {
      out.push(lineDeco("cm-p-free").range(line.from));
    }
  }
  // Final empty line after the last newline: a blank.
  for (let i = n + 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (line.length === 0) out.push(lineDeco("cm-p-blank").range(line.from));
  }
  return Decoration.set(out, true);
}

export const plannerField = StateField.define<PlannerState>({
  create(state) {
    const a = analyse(state.doc.toString());
    return { a, ctx: DEFAULT_CTX, deco: build(state, a, DEFAULT_CTX) };
  },
  update(value, tr) {
    let ctx = value.ctx;
    let known: Document | null = null;
    for (const e of tr.effects) {
      if (e.is(setPlannerCtx)) ctx = { ...ctx, ...e.value };
      else if (e.is(setPlannerDoc)) known = e.value;
    }
    const reanalyse = tr.docChanged || (known !== null && known !== value.a.doc);
    if (!reanalyse && ctx === value.ctx) return value;
    const a = reanalyse ? analyse(tr.state.doc.toString(), known ?? undefined) : value.a;
    return { a, ctx, deco: build(tr.state, a, ctx) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

// ---------- queries ----------

/** Row of the line containing `pos` (null past the last row). */
export function rowAt(state: EditorState, pos: number): Row | null {
  const n = state.doc.lineAt(pos).number;
  return state.field(plannerField).a.rows[n - 1] ?? null;
}

/** Id of the task on the main cursor's line. */
export function cursorTaskId(state: EditorState): string | null {
  return rowAt(state, state.selection.main.head)?.task?.id ?? null;
}

/** Tasks on every line touched by the selection, in order. */
export function selectedTaskIds(state: EditorState): string[] {
  const rows = state.field(plannerField).a.rows;
  const ids: string[] = [];
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) {
      const id = rows[n - 1]?.task?.id;
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

/** Line number (1-based) of a day's header, or of its week's header, or null. */
export function headerLineOf(state: EditorState, date: string): number | null {
  const rows = state.field(plannerField).a.rows;
  const i = rows.findIndex((r) => r.info.kind === "day" && r.info.date === date);
  return i === -1 ? null : i + 1;
}

// ---------- keymap ----------

/** Ctrl+Space: tick / untick the tasks of the selected lines (all on unless all were on). */
function toggleCheckCmd(view: EditorView): boolean {
  const h = view.state.facet(plannerHandlers);
  const ids = selectedTaskIds(view.state);
  if (!h || !ids.length) return true;
  const { ctx } = view.state.field(plannerField);
  const allOn = ids.every((id) => ctx.checked.has(id));
  h.toggleCheck(ids, !allOn);
  return true;
}

/** Ctrl/Cmd + these letters belong to the app (App.vue's window keydown). */
const RESERVED_LETTERS = new Set(["z", "y", "d", "i", "m", "r", "e", "j", "n", "s", "o", "t", "w", "x"]);

function reserved(key: string | undefined): boolean {
  if (!key) return false;
  const parts = key.split("-");
  const name = parts.pop()!.toLowerCase();
  const mods = parts.map((p) => p.toLowerCase());
  const ctrl = mods.some((m) => m === "mod" || m === "ctrl" || m === "c" || m === "cmd" || m === "meta");
  if (ctrl && !mods.includes("alt") && RESERVED_LETTERS.has(name)) return true;
  if (ctrl && (name === "tab" || /^[1-9]$/.test(name))) return true;
  return false;
}

function keep(b: KeyBinding): boolean {
  return !reserved(b.key) && !reserved(b.mac) && !reserved(b.win) && !reserved(b.linux);
}

export function plannerKeymap(): Extension {
  return keymap.of([
    { key: "Ctrl-Space", run: toggleCheckCmd, preventDefault: true },
    // Escape belongs to the app (uncheck all); the search panel keeps its own Escape.
    ...defaultKeymap.filter((b) => keep(b) && b.key !== "Escape"),
    ...searchKeymap.filter(keep),
  ]);
}
