/**
 * Recurring events ("schedules"), kept in a text file next to the planning
 * file (planning.txt → planning.schedules.txt). One event per line:
 *
 *   APP: Daily - 15min @9:15 - Monday / Tuesday / Wednesday / Thursday / Friday
 *   Lunch @12:30 - 1h - Weekdays
 *   Sport @18:00 - 1h - Tue, Thu
 *
 * The time (@HH:MM) is required; the duration is optional; the last " - "
 * segment lists the days (none = every day). Blank lines and "#" comments
 * are ignored. Each day, when it becomes today, its events are written into
 * the planning file as ordinary task lines at the top of the day.
 */
import type { Document, Task } from "./model";
import { WEEKDAY_NAMES } from "./model";
import { weekdayOf } from "./dates";
import { parseBody } from "./parse";
import { addGroupAtTop, findDay, makeTask, tasksIn } from "./ops";
import { canonicalBody } from "./serialize";

export interface ScheduleEntry {
  /** 0-based line number in the schedules file. */
  line: number;
  project: string | null;
  key: string | null;
  /** Title without time, duration or days. */
  title: string;
  duration: number | null;
  /** " - P1" … " - P5" when written, else null. */
  priority: number | null;
  /** Minutes since midnight. */
  start: number;
  /** "9:15" as written back into the planning file. */
  anchor: string;
  /** Weekdays, 0 = Monday. */
  days: number[];
}

export type ScheduleLine =
  | ({ ok: true } & Omit<ScheduleEntry, "line">)
  | { ok: false; reason: string }
  | null;

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const DAY_PREFIX = ["mo", "tu", "we", "th", "fr", "sa", "su"];
const ANCHOR_RE = /(?:^|\s)@(\d{1,2})(?:[:h](\d{2})?)?(?=$|[\s,.;)])/i;
const SEP_RE = /\s+[-–—]\s+/;

/** "Mon", "monday", "Tues", "thurs" → weekday index, else null. */
function dayIndex(word: string): number | null {
  const w = word.trim().toLowerCase().replace(/\.$/, "");
  if (w.length < 2) return null;
  const i = DAY_PREFIX.indexOf(w.slice(0, 2));
  if (i === -1) return null;
  const full = WEEKDAY_NAMES[i]!.toLowerCase();
  if (full.startsWith(w)) return i;
  // "tues", "thur(s)", "weds"
  if (["tues", "thur", "thurs", "weds"].includes(w)) return i;
  return null;
}

/** Parse a day spec: "Monday / Tuesday", "Mon-Fri", "Tue, Thu", "Daily", "Weekdays", "Weekends". */
export function parseDaySpec(text: string): number[] | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  if (/^(daily|every\s*day|everyday|all\s*days?)$/.test(t)) return [...ALL_DAYS];
  if (/^(weekdays?|week\s*days?|working\s*days?)$/.test(t)) return [0, 1, 2, 3, 4];
  if (/^(weekends?|week-?ends?)$/.test(t)) return [5, 6];
  const set = new Set<number>();
  for (const part of t.split(/\s*(?:[/,&+]|\band\b)\s*/).filter(Boolean)) {
    const range = /^([a-z.]+)\s*[-–—]\s*([a-z.]+)$/.exec(part);
    if (range) {
      const a = dayIndex(range[1]!);
      const b = dayIndex(range[2]!);
      if (a === null || b === null) return null;
      for (let i = a; ; i = (i + 1) % 7) {
        set.add(i);
        if (i === b) break;
      }
      continue;
    }
    const d = dayIndex(part);
    if (d === null) return null;
    set.add(d);
  }
  return set.size ? [...set].sort((a, b) => a - b) : null;
}

/** Whether a segment looks like it was meant as a day list (to report a typo instead of ignoring it). */
function looksLikeDays(text: string): boolean {
  return /\b(mon|tue|wed|thu|fri|sat|sun|daily|week)/i.test(text) && !/[:@]/.test(text);
}

/** Parse one line of the schedules file. null = blank or comment. */
export function parseScheduleLine(raw: string): ScheduleLine {
  let s = raw.trim();
  if (!s || s.startsWith("#") || s.startsWith("//")) return null;
  s = s.replace(/^[-*]\s+/, "");

  const a = ANCHOR_RE.exec(s);
  if (!a) return { ok: false, reason: "needs a time, e.g. @9:15" };
  const h = parseInt(a[1]!, 10);
  const mm = a[2] !== undefined ? parseInt(a[2], 10) : 0;
  if (h > 23 || mm > 59) return { ok: false, reason: `@${a[1]}${a[2] ? ":" + a[2] : ""} is not a time` };
  s = (s.slice(0, a.index) + " " + s.slice(a.index + a[0].length)).replace(/\s+/g, " ").trim();

  let segs = s.split(SEP_RE).filter((x) => x.trim() !== "" && x.trim() !== "-");
  let days = ALL_DAYS;
  // "Mon - Fri" was split by the " - " separator: glue it back into a range.
  if (segs.length > 2 && dayIndex(segs[segs.length - 2]!) !== null && dayIndex(segs[segs.length - 1]!) !== null) {
    segs = [...segs.slice(0, -2), `${segs[segs.length - 2]}-${segs[segs.length - 1]}`];
  }
  if (segs.length > 1) {
    const last = segs[segs.length - 1]!;
    const d = parseDaySpec(last);
    if (d) {
      days = d;
      segs = segs.slice(0, -1);
    } else if (looksLikeDays(last)) {
      return { ok: false, reason: `unknown days "${last.trim()}" (e.g. Mon / Wed, Mon-Fri, Weekdays, Daily)` };
    }
  }
  const body = parseBody(segs.join(" - ").replace(/\s*-\s*$/, ""));
  if (!body.title.trim()) return { ok: false, reason: "needs a title" };
  const anchor = `${h}:${mm.toString().padStart(2, "0")}`;
  return {
    ok: true,
    project: body.project,
    key: body.key,
    title: body.title.trim(),
    duration: body.duration,
    priority: body.priority,
    start: h * 60 + mm,
    anchor,
    days,
  };
}

export interface ParsedSchedules {
  entries: ScheduleEntry[];
  /** Line number (0-based) → reason. */
  errors: Map<number, string>;
}

export function parseSchedules(text: string): ParsedSchedules {
  const entries: ScheduleEntry[] = [];
  const errors = new Map<number, string>();
  text.split(/\r?\n/).forEach((raw, line) => {
    const p = parseScheduleLine(raw);
    if (!p) return;
    if (p.ok) {
      const { ok: _ok, ...rest } = p;
      entries.push({ line, ...rest });
    } else errors.set(line, p.reason);
  });
  return { entries, errors };
}

/** Entries that happen on `date`, by start time. */
export function eventsFor(entries: ScheduleEntry[], date: string): ScheduleEntry[] {
  const wd = weekdayOf(date);
  return entries.filter((e) => e.days.includes(wd)).sort((a, b) => a.start - b.start || a.line - b.line);
}

/** Task body written into the planning file: "APP: Daily @9:15 - 15min". */
export function eventBody(e: ScheduleEntry): string {
  return canonicalBody({ project: e.project, key: e.key, title: `${e.title} @${e.anchor}`, duration: e.duration, priority: e.priority });
}

const stripAnchor = (title: string) =>
  title
    .replace(ANCHOR_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Whether a task of the day is this event (same key, else same project + title, time ignored). */
export function isEventTask(e: ScheduleEntry, t: Task): boolean {
  if (e.key !== null || t.key !== null) return e.key === t.key && e.key !== null;
  return e.project === t.project && stripAnchor(t.title) === e.title.replace(/\s+/g, " ").toLowerCase();
}

/** Events of `date` that the day does not already have. */
export function missingEvents(doc: Document, entries: ScheduleEntry[], date: string): ScheduleEntry[] {
  const day = findDay(doc, date);
  const tasks = day ? tasksIn(day.items) : [];
  return eventsFor(entries, date).filter((e) => !tasks.some((t) => isEventTask(e, t)));
}

/**
 * Write the missing events of `date` at the top of that day, as one group
 * sorted by time. Nothing happens when the date's week is not in the file.
 * Returns the number of lines added.
 */
export function applySchedules(doc: Document, entries: ScheduleEntry[], date: string): number {
  const missing = missingEvents(doc, entries, date);
  if (!missing.length) return 0;
  return addGroupAtTop(doc, date, missing.map((e) => makeTask(eventBody(e)))) ? missing.length : 0;
}

/** planning.txt → planning.schedules.txt */
export function schedulePathOf(path: string): string {
  const m = /^(.*?)(\.[^./\\]+)?$/.exec(path)!;
  return `${m[1]}.schedules${m[2] ?? ".txt"}`;
}

export const SCHEDULES_TEMPLATE = `# Recurring events. One per line: title @time - duration - days
# Each day, when it becomes today, its events are added at the top of the day.
# Days: Monday / Tuesday, Mon-Fri, Tue, Thu, Weekdays, Weekends, Daily (none = every day).
#
# APP: Daily - 15min @9:15 - Monday / Tuesday / Wednesday / Thursday / Friday
`;
