import type { Day, Document, Line, Task, Week } from "./model";
import { isTask } from "./model";

export interface Totals {
  /** Minutes of all non-cancelled tasks. */
  planned: number;
  /** Minutes of done tasks. */
  done: number;
  /** Minutes still open (todo + in progress). */
  left: number;
  count: number;
  openCount: number;
  doneCount: number;
}

export function emptyTotals(): Totals {
  return { planned: 0, done: 0, left: 0, count: 0, openCount: 0, doneCount: 0 };
}

function accumulate(t: Totals, task: Task): void {
  if (task.status === "cancelled") return;
  const d = task.duration ?? 0;
  t.count++;
  t.planned += d;
  // "In Progress Today Done": today's share is done.
  if (task.status === "done" || task.status === "todaydone") {
    t.done += d;
    t.doneCount++;
  } else {
    t.left += d;
    t.openCount++;
  }
}

export function totalsOf(items: Line[]): Totals {
  const t = emptyTotals();
  for (const l of items) if (isTask(l)) accumulate(t, l);
  return t;
}

export function dayTotals(day: Day): Totals {
  return totalsOf(day.items);
}

export function weekTotals(week: Week): Totals {
  const t = emptyTotals();
  for (const d of week.days) for (const l of d.items) if (isTask(l)) accumulate(t, l);
  return t;
}

/** Per-project totals for a week, ordered by planned minutes descending. */
export function weekByProject(week: Week): Array<{ project: string; totals: Totals }> {
  const map = new Map<string, Totals>();
  for (const d of week.days)
    for (const l of d.items) {
      if (!isTask(l) || l.status === "cancelled") continue;
      const p = l.project ?? "—";
      let t = map.get(p);
      if (!t) map.set(p, (t = emptyTotals()));
      accumulate(t, l);
    }
  return [...map.entries()]
    .map(([project, totals]) => ({ project, totals }))
    .sort((a, b) => b.totals.planned - a.totals.planned || a.project.localeCompare(b.project));
}

/** Anchored tasks of a day, sorted by time. */
export function anchorsOf(day: Day): Task[] {
  return day.items
    .filter((l): l is Task => isTask(l) && l.anchor !== null && l.status !== "cancelled")
    .sort((a, b) => a.anchor!.localeCompare(b.anchor!));
}

/** A run of lines between blank lines, as written in the file. */
export interface Group {
  /** Project of the first task, or null. */
  label: string | null;
  tasks: Task[];
}

/** The blank-line-separated groups of a container that hold at least one task. */
export function groupsOf(items: Line[]): Group[] {
  const groups: Group[] = [];
  let cur: Task[] = [];
  const flush = () => {
    if (cur.length) groups.push({ label: cur.find((t) => t.project)?.project ?? null, tasks: cur });
    cur = [];
  };
  for (const l of items) {
    if (l.kind === "blank") flush();
    else if (isTask(l)) cur.push(l);
  }
  flush();
  return groups;
}

export interface TimelineBlock {
  task: Task;
  /** Minutes since midnight. */
  start: number;
  /** Minutes; tasks without a duration get 30. */
  length: number;
}

/** Anchored, non-cancelled tasks of a day placed on a time line. */
export function timelineOf(day: Day): TimelineBlock[] {
  return anchorsOf(day).map((task) => {
    const [h, m] = task.anchor!.split(":").map((s) => parseInt(s, 10));
    return { task, start: h! * 60 + m!, length: task.duration ?? 30 };
  });
}

/** Distinct projects across the whole document, most used first. */
export function projectsOf(doc: Document): string[] {
  const count = new Map<string, number>();
  const visit = (items: Line[]) => {
    for (const l of items) if (isTask(l) && l.project) count.set(l.project, (count.get(l.project) ?? 0) + 1);
  };
  if (doc.backlog) visit(doc.backlog.items);
  for (const w of doc.weeks) for (const d of w.days) visit(d.items);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

/** "1h30" style for totals; 0 → "0". */
export function fmtMinutes(m: number): string {
  if (m === 0) return "0";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h === 0) return `${mm}min`;
  if (mm === 0) return `${h}h`;
  return `${h}h${mm.toString().padStart(2, "0")}`;
}
