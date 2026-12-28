/**
 * A day layout adjusted by hand on the timeline: the shown suggestion is frozen
 * the first time a block is moved, then edited block by block. Display only —
 * kept in the app settings, never written to the planning file.
 *
 * - Blocks point at tasks by id, else by body (the line was edited, or the app
 *   restarted), like Grok's refs; blocks of deleted or cancelled tasks drop out.
 * - Tasks with an @time are not stored: they always come from the file.
 * - Blocks may overlap: overlapping tasks run in parallel.
 * - What a task's blocks do not cover (its duration, else 30 min) is overflow,
 *   shown in the "Remaining" tray; new tasks of the day start there.
 */
import type { Line, Task } from "./model";
import { isTask } from "./model";
import type { Range } from "./hours";
import { DEFAULT_TASK_MINUTES, type SuggestBlock, type Suggestion } from "./suggest";
import { outsideHours, resolveRefs, type PlanRef } from "./llmPlan";

/** Grid step of the timeline edits, in minutes. */
export const SNAP = 15;

export interface ManualBlock {
  taskId: string;
  /** Task body when stored, to find the task again after its id changed. */
  body: string;
  /** Minutes since midnight. */
  start: number;
  end: number;
}

export interface ManualPlan {
  /** Placed blocks of the tasks without an @time. */
  blocks: ManualBlock[];
}

/** Key of a block on the timeline: task id and start. */
export const blockKey = (b: { taskId: string; start: number }): string => `${b.taskId}@${b.start}`;

export const snap = (minutes: number): number => Math.round(minutes / SNAP) * SNAP;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const byTime = (a: ManualBlock, b: ManualBlock) => a.start - b.start || a.taskId.localeCompare(b.taskId);

/** Sorted by time, without empty blocks. Kept as shown, so the keys of the shown blocks still match. */
function sorted(blocks: ManualBlock[]): ManualPlan {
  return { blocks: blocks.filter((b) => b.end > b.start).sort(byTime) };
}

/** After an edit: sorted, with back-to-back blocks of the same task merged into one. */
function normalize(blocks: ManualBlock[]): ManualPlan {
  const byTask = blocks.filter((b) => b.end > b.start).sort((a, b) => a.taskId.localeCompare(b.taskId) || a.start - b.start);
  const out: ManualBlock[] = [];
  for (const b of byTask) {
    const last = out[out.length - 1];
    if (last && last.taskId === b.taskId && last.end === b.start) last.end = b.end;
    else out.push({ ...b });
  }
  return { blocks: out.sort(byTime) };
}

/** Freeze the shown layout (its blocks that are not fixed by an @time). */
export function snapshotPlan(s: Suggestion, items: Line[]): ManualPlan {
  const byId = new Map(items.filter(isTask).map((t) => [t.id, t]));
  const blocks: ManualBlock[] = [];
  for (const b of s.blocks) {
    const t = byId.get(b.taskId);
    if (!b.fixed && t) blocks.push({ taskId: t.id, body: t.body, start: b.start, end: b.end });
  }
  return sorted(blocks);
}

/** The plan with its blocks pointing at the current tasks; blocks of tasks that are gone, cancelled or now fixed drop out. */
export function rebasePlan(plan: ManualPlan, items: Line[]): ManualPlan {
  const tasks = items.filter(isTask);
  const seen = new Set<string>();
  const refs: PlanRef[] = [];
  for (const b of plan.blocks)
    if (!seen.has(b.taskId)) {
      seen.add(b.taskId);
      refs.push({ ref: b.taskId, taskId: b.taskId, body: b.body });
    }
  const byRef = resolveRefs(refs, tasks);
  const blocks: ManualBlock[] = [];
  for (const b of plan.blocks) {
    const t = byRef.get(b.taskId);
    if (t && t.status !== "cancelled" && t.anchor === null) blocks.push({ taskId: t.id, body: t.body, start: b.start, end: b.end });
  }
  return sorted(blocks);
}

function anchorMinutes(t: Task): number | null {
  if (!t.anchor) return null;
  const [h, m] = t.anchor.split(":").map((s) => parseInt(s, 10));
  return h! * 60 + m!;
}

/** The plan as a Suggestion for the current tasks of the day (same shape as the local and Grok layouts). */
export function applyManualPlan(plan: ManualPlan, items: Line[], ranges: Range[]): Suggestion {
  const tasks = items.filter(isTask).filter((t) => t.status !== "cancelled");
  const blocks: SuggestBlock[] = [];
  for (const t of tasks) {
    const at = anchorMinutes(t);
    if (at === null) continue;
    const len = t.duration ?? DEFAULT_TASK_MINUTES;
    blocks.push({ taskId: t.id, label: t.body, status: t.status, start: at, end: at + len, fixed: true, guessed: t.duration === null, overtime: false, part: 1, parts: 1 });
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const placed = new Map<string, number>();
  for (const b of rebasePlan(plan, items).blocks) {
    const t = byId.get(b.taskId);
    if (!t) continue;
    placed.set(t.id, (placed.get(t.id) ?? 0) + b.end - b.start);
    blocks.push({
      taskId: t.id,
      label: t.body,
      status: t.status,
      start: b.start,
      end: b.end,
      fixed: false,
      guessed: t.duration === null,
      overtime: outsideHours(b.start, b.end, ranges),
      part: 1,
      parts: 1,
    });
  }
  blocks.sort((a, b) => a.start - b.start);
  const perTask = new Map<string, SuggestBlock[]>();
  for (const b of blocks) if (!b.fixed) perTask.set(b.taskId, [...(perTask.get(b.taskId) ?? []), b]);
  for (const list of perTask.values()) list.forEach((b, i) => ((b.part = i + 1), (b.parts = list.length)));

  const overflow: Suggestion["overflow"] = [];
  for (const t of tasks) {
    if (t.anchor !== null) continue;
    const left = (t.duration ?? DEFAULT_TASK_MINUTES) - (placed.get(t.id) ?? 0);
    if (left > 0) overflow.push({ taskId: t.id, minutes: left });
  }
  const startOf = new Map<string, number>();
  for (const b of blocks) if (!startOf.has(b.taskId)) startOf.set(b.taskId, b.start);
  return { blocks, overflow, startOf };
}

// ---------- edits (each returns a new plan) ----------

/** Shift the blocks with these keys by `delta` minutes, together, kept within [0, limit]. */
export function moveBlocks(plan: ManualPlan, keys: string[], delta: number, limit: number): ManualPlan {
  const sel = new Set(keys);
  const moving = plan.blocks.filter((b) => sel.has(blockKey(b)));
  if (!moving.length) return plan;
  const lo = Math.min(...moving.map((b) => b.start));
  const hi = Math.max(...moving.map((b) => b.end));
  const d = clamp(delta, -lo, Math.max(0, limit - hi));
  if (d === 0) return plan;
  return normalize(plan.blocks.map((b) => (sel.has(blockKey(b)) ? { ...b, start: b.start + d, end: b.end + d } : b)));
}

/** Move the end of a block (at least SNAP minutes long, at most `limit`). A shorter block sends the rest to Remaining. */
export function resizeBlock(plan: ManualPlan, key: string, end: number, limit: number): ManualPlan {
  return normalize(plan.blocks.map((b) => (blockKey(b) === key ? { ...b, end: clamp(end, b.start + SNAP, Math.max(b.start + SNAP, limit)) } : b)));
}

/** Take blocks off the timeline: their minutes go back to Remaining. */
export function unplaceBlocks(plan: ManualPlan, keys: string[]): ManualPlan {
  const sel = new Set(keys);
  return normalize(plan.blocks.filter((b) => !sel.has(blockKey(b))));
}

/** Put `minutes` of a task on the timeline at `start` (from the Remaining tray). */
export function placeTask(plan: ManualPlan, task: Pick<Task, "id" | "body">, start: number, minutes: number, limit: number): ManualPlan {
  const s = clamp(start, 0, Math.max(0, limit - SNAP));
  const e = Math.min(s + Math.max(minutes, SNAP), limit);
  return normalize([...plan.blocks, { taskId: task.id, body: task.body, start: s, end: e }]);
}
