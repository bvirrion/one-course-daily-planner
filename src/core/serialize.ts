import type { Document, Line, Task } from "./model";
import { STATUS_LABEL } from "./model";
import { formatWeekHeader } from "./dates";
import { formatDuration } from "./duration";
import { weekdayName } from "./parse";

/** Canonical body from parsed fields: "OPS-42: Renew certificates - P1 - 30min". */
export function canonicalBody(t: Pick<Task, "project" | "key" | "title" | "duration"> & Partial<Pick<Task, "priority">>): string {
  const prefix = t.key ?? t.project;
  let s = prefix ? `${prefix}: ${t.title}` : t.title;
  if (t.priority != null) s += ` - P${t.priority}`;
  if (t.duration !== null) s += ` - ${formatDuration(t.duration)}`;
  return s;
}

/** Full line for a task: raw body + status suffix. */
export function taskLine(t: Task): string {
  const suffix = t.status === "todo" ? "" : `  // ${STATUS_LABEL[t.status]}`;
  return `- ${t.body}${suffix}`;
}

function emitLine(l: Line, out: string[]): void {
  switch (l.kind) {
    case "blank":
      out.push("");
      break;
    case "free":
      out.push(l.raw);
      break;
    case "task":
      out.push(l.raw !== null ? l.raw : taskLine(l));
      break;
  }
}

/** What a line of the serialized file is, so editors can map line numbers to the model. */
export interface LineInfo {
  kind: "backlog" | "week" | "day" | "task" | "free" | "blank";
  /** Id of the task / free / blank line, or of the header's section. */
  id: string;
  /** Section the line belongs to: "backlog", a day's ISO date, or null (preamble / week-level lines). */
  section: string | null;
  /** ISO date for day headers; Monday's ISO date for week headers. */
  date?: string;
}

/** One entry per line of `serializeDocument(doc)`, in the same order (without the final newline). */
export function lineMap(doc: Document): LineInfo[] {
  const out: LineInfo[] = [];
  const items = (ls: Line[], section: string | null) => {
    for (const l of ls) out.push({ kind: l.kind, id: l.id, section });
  };
  items(doc.preamble, null);
  if (doc.backlog) {
    out.push({ kind: "backlog", id: doc.backlog.id, section: "backlog" });
    items(doc.backlog.items, "backlog");
  }
  for (const w of doc.weeks) {
    out.push({ kind: "week", id: w.id, section: null, date: w.monday });
    items(w.items, null);
    for (const d of w.days) {
      out.push({ kind: "day", id: d.id, section: d.date, date: d.date });
      items(d.items, d.date);
    }
  }
  return out;
}

/** Document → file text. Untouched lines are emitted from their `raw`. */
export function serializeDocument(doc: Document): string {
  const out: string[] = [];
  for (const l of doc.preamble) emitLine(l, out);
  if (doc.backlog) {
    out.push(doc.backlog.raw ?? "Backlog");
    for (const l of doc.backlog.items) emitLine(l, out);
  }
  for (const w of doc.weeks) {
    out.push(w.raw ?? formatWeekHeader(w.monday));
    for (const l of w.items) emitLine(l, out);
    for (const d of w.days) {
      out.push(d.raw ?? weekdayName(d.weekday));
      for (const l of d.items) emitLine(l, out);
    }
  }
  if (out.length === 0) return "";
  return out.join("\n") + "\n";
}
