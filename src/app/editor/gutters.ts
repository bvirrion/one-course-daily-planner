/**
 * Planner gutters, left to right: the group checkbox with its bracket, the
 * line numbers, the per-task checkbox. Markers are derived from the planner
 * field (cached per field value).
 */
import { type Extension, RangeSet, RangeSetBuilder } from "@codemirror/state";
import { type BlockInfo, EditorView, GutterMarker, gutter, gutterLineClass, lineNumbers } from "@codemirror/view";
import { plannerField, plannerHandlers, type PlannerState } from "./planner";
import type { GroupPos } from "./rows";

class CheckMarker extends GutterMarker {
  constructor(readonly on: boolean) {
    super();
  }
  override eq(o: CheckMarker): boolean {
    return o.on === this.on;
  }
  override toDOM(): Node {
    const s = document.createElement("span");
    s.className = this.on ? "cb on" : "cb";
    s.title = this.on ? "Uncheck (drag to move the checked lines)" : "Check this line";
    return s;
  }
}

class GroupMarker extends GutterMarker {
  constructor(
    readonly pos: GroupPos,
    readonly state: "on" | "mixed" | "off",
  ) {
    super();
  }
  override eq(o: GroupMarker): boolean {
    return o.pos === this.pos && o.state === this.state;
  }
  override toDOM(): Node {
    const s = document.createElement("span");
    s.className = `cm-p-gbr ${this.pos}${this.state === "on" ? " on" : ""}`;
    if (this.pos === "first") {
      const cb = document.createElement("span");
      cb.className = `cb cm-p-gcb${this.state === "on" ? " on" : this.state === "mixed" ? " mixed" : ""}`;
      cb.title = this.state === "on" ? "Uncheck this group" : "Check the whole group";
      s.appendChild(cb);
    }
    return s;
  }
}

class CheckedLineClass extends GutterMarker {
  override elementClass = "cm-p-gchk";
}
const checkedLineClass = new CheckedLineClass();

interface Sets {
  checks: RangeSet<GutterMarker>;
  groups: RangeSet<GutterMarker>;
}

const cache = new WeakMap<PlannerState, Sets>();
const ON = new CheckMarker(true);
const OFF = new CheckMarker(false);

function setsOf(view: EditorView): Sets {
  const ps = view.state.field(plannerField);
  const hit = cache.get(ps);
  if (hit) return hit;
  const doc = view.state.doc;
  const checks = new RangeSetBuilder<GutterMarker>();
  const groups = new RangeSetBuilder<GutterMarker>();
  const { rows } = ps.a;
  const checked = ps.ctx.checked;
  const n = Math.min(rows.length, doc.lines);
  for (let i = 0; i < n; i++) {
    const r = rows[i]!;
    const from = doc.line(i + 1).from;
    if (r.group && r.groupPos) {
      const on = r.group.filter((id) => checked.has(id)).length;
      const st = on === r.group.length ? "on" : on > 0 ? "mixed" : "off";
      groups.add(from, from, new GroupMarker(r.groupPos, st));
    }
    if (r.task) {
      const on = checked.has(r.task.id);
      checks.add(from, from, on ? ON : OFF);
    }
  }
  const sets = { checks: checks.finish(), groups: groups.finish() };
  cache.set(ps, sets);
  return sets;
}

function rowOf(view: EditorView, line: BlockInfo) {
  const n = view.state.doc.lineAt(line.from).number;
  return view.state.field(plannerField).a.rows[n - 1] ?? null;
}

const swallow = (_v: EditorView, _l: BlockInfo, e: Event) => {
  e.preventDefault();
  return true;
};

const groupGutter = gutter({
  class: "cm-p-ggutter",
  markers: (v) => setsOf(v).groups,
  domEventHandlers: {
    mousedown: swallow,
    click(view, line, e) {
      const r = rowOf(view, line);
      if (!r?.group || r.groupPos !== "first") return false;
      if (!(e.target as HTMLElement).closest(".cm-p-gcb")) return false;
      const checked = view.state.field(plannerField).ctx.checked;
      const all = r.group.every((id) => checked.has(id));
      view.state.facet(plannerHandlers)?.toggleCheck(r.group, !all);
      return true;
    },
  },
});

const checkGutter = gutter({
  class: "cm-p-cbgutter",
  markers: (v) => setsOf(v).checks,
  domEventHandlers: {
    mousedown: swallow,
    pointerdown(view, line, e) {
      const r = rowOf(view, line);
      if (!r?.task) return false;
      if (view.state.field(plannerField).ctx.checked.has(r.task.id)) {
        view.state.facet(plannerHandlers)?.dragChecked(e as PointerEvent);
      }
      return false;
    },
    click(view, line) {
      const r = rowOf(view, line);
      if (!r?.task) return false;
      view.state.facet(plannerHandlers)?.toggleCheck([r.task.id]);
      return true;
    },
  },
});

export function plannerGutters(): Extension {
  return [
    groupGutter,
    lineNumbers({ domEventHandlers: { mousedown: swallow } }),
    checkGutter,
    gutterLineClass.compute([plannerField], (state) => {
      // Checked task lines: tint the line number too.
      const ps = state.field(plannerField);
      const b = new RangeSetBuilder<GutterMarker>();
      const n = Math.min(ps.a.rows.length, state.doc.lines);
      for (let i = 0; i < n; i++) {
        const t = ps.a.rows[i]!.task;
        if (t && ps.ctx.checked.has(t.id)) {
          const from = state.doc.line(i + 1).from;
          b.add(from, from, checkedLineClass);
        }
      }
      return b.finish();
    }),
  ];
}
