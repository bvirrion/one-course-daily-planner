/**
 * "Suggest my day" by an LLM (Grok): the request sent for one day, the JSON
 * format the reply must follow, and the decoding of that reply into the same
 * `Suggestion` the local layout produces (so the UI shows both the same way).
 *
 * Grok only decides the ORDER of the tasks and which ones to leave out; the
 * times always come from the local layout engine (`suggestDay`), so a plan
 * can never give a task more or less than its duration, put an open task
 * before now, overlap a fixed task, or split a task where nothing interrupts
 * it.
 *
 * Tasks are named T1…Tn in the request; the reply refers to them by that name:
 *
 *   { "order": [ "T3", "T1", … ],
 *     "unscheduled": [ { "ref": "T7", "reason": "…" } ],
 *     "summary": "…" }
 */
import type { Line, Task } from "./model";
import { isTask, priorityOf, STATUS_LABEL, WEEKDAY_NAMES } from "./model";
import { weekdayOf } from "./dates";
import type { Range } from "./hours";
import { DEFAULT_TASK_MINUTES, freeMinutes, suggestDay, type Suggestion } from "./suggest";

export interface PlanRef {
  ref: string;
  taskId: string;
  /** Task body when asked, to find the task again after its line was edited. */
  body: string;
}

export interface PlanRequest {
  system: string;
  user: string;
  refs: PlanRef[];
}

/** JSON schema the reply must follow (sent as response_format). */
export const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["order", "unscheduled", "summary"],
  properties: {
    order: {
      type: "array",
      description: "Task references (e.g. T3) in the order to do them, each once; fixed tasks left out",
      items: { type: "string" },
    },
    unscheduled: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ref", "reason"],
        properties: { ref: { type: "string" }, reason: { type: "string" } },
      },
    },
    summary: { type: "string", description: "One or two sentences explaining the choices" },
  },
} as const;

const hhmm = (m: number) => `${Math.floor(m / 60).toString().padStart(2, "0")}:${(m % 60).toString().padStart(2, "0")}`;

const SYSTEM = `You help the user order one working day. You receive the day's tasks and constraints as JSON and reply with JSON only.

You decide the ORDER of the tasks, not their times. The app computes every time itself from your order: it keeps fixed tasks at their time, gives each task exactly its duration, places the "In Progress" tasks around "now" (already started, taken as half done; side by side when there are several), starts the "To Do" tasks at "now" once those end, splits a task only around breaks and fixed tasks, and stops at the end of the working hours.

Rules:
- "order": every task ref you want done today, each exactly once, in the order to do them.
- Leave out tasks with "fixed_at": they happen at that time whatever the order.
- First list the tasks with status "Done" or "In Progress Today Done" (already worked on today), in the order they were most likely done.
- Then the tasks with status "In Progress": on today their place does not depend on the order (they are around "now"); on another day ("now" is null) they are laid out with the "To Do" tasks, so order them with those.
- Then the "To Do" tasks, in the order to do them from "now" on.
- "priority" goes from "P1" (most important) to "P5" (least important; also every task the user gave no priority). Order the "To Do" tasks by priority, P1 first. Within a priority: follow the user's preferences, focus work early, related tasks together, short tasks next to meetings.
- You may put a task before one of higher priority only when the user's preferences or a clear reason ask for it (it depends on that task, or it is short and goes next to a related task or meeting); then say why in the summary.
- "available_minutes" is the working time left from "now" until the end of the working hours, fixed tasks excluded. Open tasks that do not fit are shown to the user as "Remaining" automatically, so put the least important ones (lowest priority) last; do not drop tasks just because time is short.
- "unscheduled": only for a task that should clearly not be done today, with a short reason. A task listed there must not be in "order".
- Tasks with a "file" come from several planning files of the same person (for example work and personal): the file is context, not a priority.
- Never invent tasks, times or durations.
- "summary": one or two short sentences explaining the order, in the user's language if the tasks make it obvious, else English. Name tasks by their key or title, never by their ref (T1, T2…), which the user does not see. Do not quote times.`;

/**
 * Build the request for one day. `now` is minutes since midnight (today), else
 * null. `fileOf` names the planning file of each task when the day merges several.
 */
export function buildPlanRequest(
  items: Line[],
  date: string,
  now: number | null,
  ranges: Range[],
  preferences: string,
  fileOf?: (t: Task) => string | null,
): PlanRequest {
  const tasks = items.filter(isTask).filter((t) => t.status !== "cancelled");
  const refs: PlanRef[] = tasks.map((t, i) => ({ ref: `T${i + 1}`, taskId: t.id, body: t.body }));
  const payload = {
    date,
    weekday: WEEKDAY_NAMES[weekdayOf(date)],
    now: now === null ? null : hhmm(now),
    working_hours: ranges.map((r) => `${hhmm(r.start)}-${hhmm(r.end)}`),
    end_of_working_day: ranges.length ? hhmm(ranges[ranges.length - 1]!.end) : null,
    available_minutes: freeMinutes(items, ranges, now),
    preferences: preferences.trim() || null,
    tasks: tasks.map((t, i) => ({
      ref: refs[i]!.ref,
      key: t.key,
      project: t.project,
      title: t.title,
      duration_min: t.duration ?? DEFAULT_TASK_MINUTES,
      duration_guessed: t.duration === null,
      status: STATUS_LABEL[t.status],
      priority: `P${priorityOf(t)}`,
      fixed_at: t.anchor,
      ...(fileOf ? { file: fileOf(t) } : {}),
    })),
  };
  return { system: SYSTEM, user: JSON.stringify(payload, null, 1), refs };
}

// ---------- decoding the reply ----------

export interface PlanReply {
  suggestion: Suggestion;
  summary: string;
  /** Reasons given for the tasks left out, by task id. */
  reasons: Map<string, string>;
  /** Things that were fixed or ignored while decoding. */
  warnings: string[];
}

/** Parse JSON even when wrapped in a ```json fence or surrounded by text. */
function looseJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a !== -1 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        /* fall through */
      }
    }
    throw new Error("Grok's reply is not valid JSON.");
  }
}

function parseHHMM(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(\d{1,2})[:h](\d{2})\s*$/.exec(v);
  if (!m) return null;
  const h = parseInt(m[1]!, 10);
  const mm = parseInt(m[2]!, 10);
  if (h > 24 || mm > 59 || (h === 24 && mm > 0)) return null;
  return h * 60 + mm;
}

/** Whether a block lies before the working day or after its end ("after hours"). */
export function outsideHours(start: number, end: number, ranges: Range[]): boolean {
  if (!ranges.length) return false;
  return start >= ranges[ranges.length - 1]!.end || end <= ranges[0]!.start;
}

/**
 * Resolve each ref to a current task: same id, else the same body (the line
 * was edited or moved), else nothing (the task is gone).
 */
export function resolveRefs(refs: PlanRef[], tasks: Task[]): Map<string, Task> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = new Map<string, Task>();
  const used = new Set<string>();
  for (const r of refs) {
    const t = byId.get(r.taskId) ?? tasks.find((x) => !used.has(x.id) && x.body === r.body);
    if (t) {
      out.set(r.ref, t);
      used.add(t.id);
    }
  }
  return out;
}

/**
 * The refs of the reply in order: its "order" list, or — for a reply with
 * timed blocks ({ "plan": [{ ref, start, end }] }) — the refs by first start.
 */
function orderedRefs(data: { order?: unknown; plan?: unknown }): string[] | null {
  if (Array.isArray(data.order)) return data.order.filter((r): r is string => typeof r === "string").map((r) => r.trim());
  if (!Array.isArray(data.plan)) return null;
  const firsts = new Map<string, number>();
  data.plan.forEach((raw: Record<string, unknown>, i) => {
    const ref = typeof raw?.ref === "string" ? raw.ref.trim() : "";
    const start = parseHHMM(raw?.start) ?? 24 * 60 + i;
    if (ref && (!firsts.has(ref) || start < firsts.get(ref)!)) firsts.set(ref, start);
  });
  return [...firsts.entries()].sort((a, b) => a[1] - b[1]).map(([ref]) => ref);
}

/**
 * Decode a reply into a Suggestion for the current tasks of the day: Grok's
 * order and left-out tasks, laid out by `suggestDay` from `now` (minutes since
 * midnight on today, else null).
 */
export function parsePlanReply(text: string, refs: PlanRef[], items: Line[], ranges: Range[], now: number | null): PlanReply {
  const data = looseJson(text) as { order?: unknown; plan?: unknown; unscheduled?: unknown; summary?: unknown };
  const listed = data && typeof data === "object" ? orderedRefs(data) : null;
  if (!listed) throw new Error('Grok\'s reply has no "order" list.');
  const byRef = resolveRefs(refs, items.filter(isTask));
  const warnings: string[] = [];

  const order: string[] = [];
  for (const ref of listed) {
    const t = byRef.get(ref);
    if (!t) warnings.push(`unknown task ${ref || "(no ref)"} ignored`);
    else if (order.includes(t.id)) warnings.push(`${ref} listed twice`);
    else order.push(t.id);
  }

  const reasons = new Map<string, string>();
  const exclude = new Set<string>();
  if (Array.isArray(data.unscheduled))
    for (const u of data.unscheduled as Array<Record<string, unknown>>) {
      const ref = typeof u?.ref === "string" ? u.ref.trim() : "";
      const t = byRef.get(ref);
      if (!t) continue;
      if (typeof u.reason === "string") reasons.set(t.id, u.reason);
      // Listed in both: the order wins (the task is planned).
      if (!order.includes(t.id) && t.anchor === null) exclude.add(t.id);
    }

  return {
    suggestion: suggestDay(items, ranges, { now, order, exclude }),
    summary: typeof data.summary === "string" ? data.summary.trim() : "",
    reasons,
    warnings,
  };
}

/** The day's task lines, to tell when a plan no longer matches the file. */
export function daySignature(items: Line[]): string {
  return items
    .filter(isTask)
    .map((t) => `${t.body}|${t.status}`)
    .join("\n");
}
