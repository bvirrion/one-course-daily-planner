/**
 * "Suggest my day": lay a day's tasks out on the working hours. Used as is for
 * the local layout (priority, then file order), and with Grok's order for Grok's plan — Grok
 * only picks the order, the times always come from here. Display only —
 * nothing is written to the file.
 *
 * - Tasks with an @time stay at that time (fixed).
 * - Done tasks (and In Progress Today Done) are laid out first, from the start of the working day.
 * - In Progress tasks are already started: on today each is taken as half
 *   done at `now` — one block of its whole duration around now, edges on the
 *   15-min grid — and several run in parallel. On other days they are laid
 *   out with the To Do tasks.
 * - To Do tasks follow, never before `now` on today nor before the In Progress
 *   tasks end, by priority (P1 first; no priority = P5), in file order within
 *   a priority.
 * - Cancelled tasks are left out. A task without a duration counts 30 min.
 * - Each task gets exactly its duration. It is split only where a break or a
 *   fixed task interrupts it (In Progress tasks on today are never split), and never into a piece shorter than 15 min —
 *   neither on the timeline nor left over for Remaining.
 * - To Do tasks start at `now` rounded up to 5 min (`planStart`).
 * - Nothing is planned after the working hours: what does not fit is
 *   reported as overflow (the "Remaining" tray), and so is every task after it.
 */
import type { Line, Status, Task } from "./model";
import { isTask, priorityOf } from "./model";
import type { Range } from "./hours";

export const DEFAULT_TASK_MINUTES = 30;

/** Latest time a block can be dragged to by hand: 23:00, or the end of the working day when later. */
export function layoutEnd(ranges: Range[]): number {
  return Math.max(23 * 60, ranges[ranges.length - 1]?.end ?? 0);
}

/** Shortest piece a task is split into, placed or left over (a task shorter than this stays whole). */
const MIN_PART = 15;

/** Where To Do tasks start on today: `now` rounded up to the next 5 minutes. */
export function planStart(now: number): number {
  return Math.ceil(now / 5) * 5;
}

export interface SuggestBlock {
  taskId: string;
  label: string;
  status: Status;
  /** Minutes since midnight. */
  start: number;
  end: number;
  /** At its own @time. */
  fixed: boolean;
  /** No duration written: 30 min assumed. */
  guessed: boolean;
  /** After the end of the working hours (only when placed there by hand). */
  overtime: boolean;
  /** 1-based part number when the task was split, and the number of parts. */
  part: number;
  parts: number;
}

export interface Suggestion {
  blocks: SuggestBlock[];
  /** Tasks (ids) that did not fit in the working hours (or were left out), fully or partly, with the minutes left over. */
  overflow: Array<{ taskId: string; minutes: number }>;
  /** Earliest start time per task (first part). */
  startOf: Map<string, number>;
}

export interface SuggestOptions {
  /** Minutes since midnight when the day is today, else null. */
  now: number | null;
  /**
   * Task ids in the order to lay them out (Grok's) within each phase (done,
   * in progress, to do); tasks not listed follow, by priority. Default: by
   * priority, then file order.
   */
  order?: string[];
  /** Task ids not to lay out (left out by Grok): they go to the overflow whole. */
  exclude?: Set<string>;
}

/** Grid of the In Progress blocks, in minutes. */
const GRID = 15;
const toGrid = (m: number) => Math.round(m / GRID) * GRID;

/**
 * Where an In Progress task sits on today: half done at `now`, i.e. its whole
 * duration around now, with now (kept within the working day) and the half
 * on the 15-min grid.
 */
function startedSpan(t: Task, ranges: Range[], now: number): { start: number; end: number } {
  const dayStart = ranges[0]?.start ?? 0;
  const dayEnd = ranges[ranges.length - 1]?.end ?? dayStart;
  const at = Math.min(Math.max(toGrid(now), dayStart), dayEnd);
  const len = t.duration ?? DEFAULT_TASK_MINUTES;
  const start = at - toGrid(len / 2);
  return { start, end: start + len };
}

/** In Progress tasks laid out around now (on today only; anchored ones are fixed). */
const startedNow = (t: Task, now: number | null) => now !== null && t.status === "inprogress" && t.anchor === null;

/** Already worked on today: laid out first, from the start of the working day. */
const doneToday = (t: Task) => t.status === "done" || t.status === "todaydone";

function anchorMinutes(t: Task): number | null {
  if (!t.anchor) return null;
  const [h, m] = t.anchor.split(":").map((s) => parseInt(s, 10));
  return h! * 60 + m!;
}

/** Working ranges minus the fixed blocks. */
function freeGaps(ranges: Range[], fixed: Array<{ start: number; end: number }>): Range[] {
  let gaps = ranges.map((r) => ({ ...r }));
  for (const f of fixed) {
    const next: Range[] = [];
    for (const g of gaps) {
      if (f.end <= g.start || f.start >= g.end) next.push(g);
      else {
        if (f.start > g.start) next.push({ start: g.start, end: f.start });
        if (f.end < g.end) next.push({ start: f.end, end: g.end });
      }
    }
    gaps = next;
  }
  return gaps;
}

/** Fixed blocks (tasks with an @time) of a day. */
function fixedBlocks(tasks: Task[]): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const t of tasks) {
    const at = anchorMinutes(t);
    if (at !== null) out.push({ start: at, end: at + (t.duration ?? DEFAULT_TASK_MINUTES) });
  }
  return out;
}

/** Working minutes left from `now` (or the whole day), minus the fixed tasks and the rest of the In Progress ones. */
export function freeMinutes(items: Line[], ranges: Range[], now: number | null): number {
  const tasks = items.filter(isTask).filter((t) => t.status !== "cancelled");
  const from = now === null ? 0 : planStart(now);
  const busy = [...fixedBlocks(tasks), ...tasks.filter((t) => startedNow(t, now)).map((t) => startedSpan(t, ranges, now!))];
  return freeGaps(ranges, busy).reduce((n, g) => n + Math.max(0, g.end - Math.max(g.start, from)), 0);
}

export function suggestDay(items: Line[], ranges: Range[], opts: SuggestOptions): Suggestion {
  const tasks = items.filter(isTask).filter((t) => t.status !== "cancelled");
  const blocks: SuggestBlock[] = [];
  const overflow: Suggestion["overflow"] = [];

  const flowing: Task[] = [];
  for (const t of tasks) {
    const at = anchorMinutes(t);
    if (at === null) {
      flowing.push(t);
      continue;
    }
    const len = t.duration ?? DEFAULT_TASK_MINUTES;
    blocks.push({
      taskId: t.id,
      label: t.body,
      status: t.status,
      start: at,
      end: at + len,
      fixed: true,
      guessed: t.duration === null,
      overtime: false,
      part: 1,
      parts: 1,
    });
  }
  // Stable sorts: Grok's rank first, then the tasks it did not list in file
  // order (done) or by priority (to do), equal priorities in file order.
  const rank = new Map((opts.order ?? []).map((id, i) => [id, i]));
  const r = (t: Task) => rank.get(t.id) ?? rank.size;
  const done = flowing.filter(doneToday).sort((a, b) => r(a) - r(b));
  const started = flowing.filter((t) => startedNow(t, opts.now));
  const todo = flowing
    .filter((t) => !doneToday(t) && !startedNow(t, opts.now))
    .sort((a, b) => priorityOf(a) - priorityOf(b))
    .sort((a, b) => r(a) - r(b));

  let gaps = freeGaps(ranges, fixedBlocks(tasks));
  const dayStart = ranges[0]?.start ?? 0;
  const dayEnd = ranges[ranges.length - 1]?.end ?? dayStart;

  /** Place `t` from `from` on; returns where the next task can start. */
  const place = (t: Task, from: number): number => {
    let left = t.duration ?? DEFAULT_TASK_MINUTES;
    const mine: SuggestBlock[] = [];
    let cursor = from;
    for (const g of gaps) {
      if (left <= 0) break;
      const s = Math.max(g.start, cursor);
      const room = g.end - s;
      if (room <= 0) continue;
      // The whole rest fits; else split so that both this piece and what is
      // left are at least MIN_PART long (skip the gap when that is impossible).
      const take = room >= left ? left : Math.min(room, left - MIN_PART);
      if (take < left && take < MIN_PART) continue;
      mine.push({
        taskId: t.id,
        label: t.body,
        status: t.status,
        start: s,
        end: s + take,
        fixed: false,
        guessed: t.duration === null,
        overtime: false,
        part: 0,
        parts: 0,
      });
      left -= take;
      cursor = s + take;
    }
    mine.forEach((b, i) => {
      b.part = i + 1;
      b.parts = mine.length;
    });
    blocks.push(...mine);
    if (left > 0) overflow.push({ taskId: t.id, minutes: left });
    // Once a task did not fit, the next ones do not jump ahead of it.
    return left > 0 ? dayEnd : cursor;
  };

  let cursor = dayStart;
  const skip = (t: Task) => {
    if (!opts.exclude?.has(t.id)) return false;
    overflow.push({ taskId: t.id, minutes: t.duration ?? DEFAULT_TASK_MINUTES });
    return true;
  };
  for (const t of done) if (!skip(t)) cursor = place(t, cursor);
  if (opts.now !== null) {
    // Half done at now, side by side when there are several; the To Do tasks
    // go around them (the In Progress work goes on until their end).
    const busy: Array<{ start: number; end: number }> = [];
    for (const t of started) {
      if (skip(t)) continue;
      const span = startedSpan(t, ranges, opts.now);
      busy.push(span);
      blocks.push({
        taskId: t.id,
        label: t.body,
        status: t.status,
        ...span,
        fixed: false,
        guessed: t.duration === null,
        overtime: false,
        part: 1,
        parts: 1,
      });
    }
    gaps = freeGaps(gaps, busy);
    cursor = Math.max(cursor, planStart(opts.now));
  }
  for (const t of todo) if (!skip(t)) cursor = place(t, cursor);

  blocks.sort((a, b) => a.start - b.start);
  const startOf = new Map<string, number>();
  for (const b of blocks) if (!startOf.has(b.taskId)) startOf.set(b.taskId, b.start);
  return { blocks, overflow, startOf };
}
