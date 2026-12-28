import type { Backlog, Blank, Day, Document, FreeLine, Line, Status, Task, Week } from "./model";
import { WEEKDAY_NAMES } from "./model";
import { addDays, parseDayHeader, parseWeekHeader } from "./dates";
import { parseAnchor, splitDuration } from "./duration";
import { IdFactory } from "./ids";

const TASK_RE = /^\s*-\s+(.*)$/;
const STATUS_RE = /\s*\/\/\s*(in\s*-?\s*progress\s*-?\s*today\s*-?\s*done|ip\s*-?\s*today\s*-?\s*done|iptd|today\s*-?\s*done|done\s*-?\s*today|done|in\s*-?\s*progress|doing|cancell?ed|to\s*-?\s*do)\s*$/i;

/** "In Progress Today Done" and its short forms, spaces and dashes removed. */
export const TODAY_DONE_WORDS = ["inprogresstodaydone", "iptodaydone", "iptd", "todaydone", "donetoday"];
const PREFIX_RE = /^([A-Z][A-Z0-9]*)(?:-(\d+))?\s*[:,]\s*(.*)$/;
const PREFIX_DASH_RE = /^([A-Z][A-Z0-9]+)-(?=[A-Za-z])(.*)$/;

/**
 * Priority segment " - P1" … " - P5" after the title: at the end of the body,
 * or before the duration (" - 1h") or a trailing anchor (" @9h30").
 */
export const PRIORITY_RE = /\s+-\s+P([1-5])(?=\s+-\s|\s+(?:@|at\s+)\d|\s*$)/gi;

/** Remove the priority segment from a body (the last one, when several). */
export function splitPriority(text: string): { rest: string; priority: number | null; at: number; length: number } {
  let last: RegExpExecArray | null = null;
  for (const m of text.matchAll(PRIORITY_RE)) last = m as RegExpExecArray;
  if (!last) return { rest: text, priority: null, at: -1, length: 0 };
  const at = last.index!;
  const length = last[0].length;
  return { rest: text.slice(0, at) + text.slice(at + length), priority: parseInt(last[1]!, 10), at, length };
}

export function parseStatus(word: string): Status {
  const w = word.toLowerCase().replace(/[\s-]/g, "");
  if (w === "done") return "done";
  if (TODAY_DONE_WORDS.includes(w)) return "todaydone";
  if (w === "inprogress" || w === "doing") return "inprogress";
  if (w === "cancelled" || w === "canceled") return "cancelled";
  return "todo";
}

/**
 * Split a task line (without the leading "- ") into body and status.
 *
 * `strict` is for text typed by the user: everything from the first `//`
 * on is dropped from the body, and the status is null when the suffix is not
 * a recognised status word (caller keeps the previous status). Without
 * `strict` (file parsing) an unrecognised `// …` stays in the body so the
 * line round-trips unchanged.
 */
export function splitStatus(text: string, strict?: false): { body: string; status: Status };
export function splitStatus(text: string, strict: true): { body: string; status: Status | null };
export function splitStatus(text: string, strict = false): { body: string; status: Status | null } {
  const m = STATUS_RE.exec(text);
  if (m) return { body: text.slice(0, m.index).trimEnd(), status: parseStatus(m[1]!) };
  if (strict) {
    const i = text.indexOf("//");
    if (i !== -1) return { body: text.slice(0, i).trimEnd(), status: null };
  }
  return { body: text.trimEnd(), status: "todo" };
}

export interface ParsedBody {
  project: string | null;
  key: string | null;
  title: string;
  duration: number | null;
  anchor: string | null;
  priority: number | null;
}

/** Parse the body of a task: prefix, title, priority, duration, anchor. */
export function parseBody(body: string): ParsedBody {
  let project: string | null = null;
  let key: string | null = null;
  let rest = body.trim();
  const p = PREFIX_RE.exec(rest);
  if (p) {
    project = p[1]!;
    key = p[2] !== undefined ? `${p[1]}-${p[2]}` : null;
    rest = p[3]!;
  } else {
    const q = PREFIX_DASH_RE.exec(rest);
    if (q) {
      project = q[1]!;
      rest = q[2]!;
    }
  }
  const { rest: unprioritised, priority } = splitPriority(rest);
  const { title, duration } = splitDuration(unprioritised);
  return { project, key, title, duration, anchor: parseAnchor(title), priority };
}

/** Build a Task from a raw file line. Returns null if the line is not a task. */
export function parseTaskLine(raw: string, id: string): Task | null {
  const m = TASK_RE.exec(raw);
  if (!m) return null;
  const { body, status } = splitStatus(m[1]!);
  const parsed = parseBody(body);
  return { kind: "task", id, raw, body, status, ...parsed };
}

/**
 * Parse a whole planning file. Never throws, never drops a line: unknown
 * lines become FreeLine entries in whatever section they appear in.
 */
export function parseDocument(text: string): Document {
  const ids = new IdFactory();
  const lines = text.split(/\r?\n/);
  // A trailing newline yields a final empty string; drop it (serialize adds it back).
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  const doc: Document = { preamble: [], backlog: null, weeks: [] };
  let sink: Line[] = doc.preamble;
  let path = "pre";
  let week: Week | null = null;

  const push = (raw: string) => {
    if (raw.trim() === "") {
      const b: Blank = { kind: "blank", id: ids.stable(path, "") };
      sink.push(b);
      return;
    }
    const task = parseTaskLine(raw, ids.stable(path, raw));
    if (task) {
      sink.push(task);
      return;
    }
    const f: FreeLine = { kind: "free", id: ids.stable(path, raw), raw };
    sink.push(f);
  };

  for (const raw of lines) {
    if (/^\s*backlog\s*$/i.test(raw) && doc.backlog === null) {
      path = "backlog";
      const b: Backlog = { kind: "backlog", id: "backlog", raw, items: [] };
      doc.backlog = b;
      sink = b.items;
      week = null;
      continue;
    }
    const monday = parseWeekHeader(raw);
    if (monday !== null) {
      path = `w:${monday}`;
      const w: Week = { kind: "week", id: ids.stable("week", monday), raw, monday, items: [], days: [] };
      doc.weeks.push(w);
      week = w;
      sink = w.items;
      continue;
    }
    const wd = week ? parseDayHeader(raw) : null;
    if (wd !== null && week) {
      const date = addDays(week.monday, wd);
      path = `d:${date}`;
      const d: Day = { kind: "day", id: ids.stable("day", date), raw, weekday: wd, date, items: [] };
      week.days.push(d);
      sink = d.items;
      continue;
    }
    push(raw);
  }
  return doc;
}

export function weekdayName(weekday: number): string {
  return WEEKDAY_NAMES[weekday] ?? "Monday";
}
