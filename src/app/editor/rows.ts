/**
 * Pure analysis of the editor text for the planner decorations: one Row per
 * line (what the line is, its task / day / week) and the character spans of a
 * task line (dash, key, title, priority, duration, anchor, status suffix).
 *
 * When the text is exactly the serialization of the tab's Document, rows come
 * from `lineMap` (so ids match `tab.doc`, even after an action gave tasks
 * in-memory ids). Otherwise they are built by walking the text with the same
 * header rules as `parseDocument`, pulling items from the parsed containers in
 * order, so they stay aligned with the text even when the file's sections are
 * out of the canonical order (e.g. a Backlog written after the weeks).
 */
import type { Day, Document, Line, Task, Week } from "@/core/model";
import { parseDayHeader, parseWeekHeader } from "@/core/dates";
import { parseDuration } from "@/core/duration";
import { parseDocument, splitPriority, TODAY_DONE_WORDS } from "@/core/parse";
import { lineMap, serializeDocument, type LineInfo } from "@/core/serialize";

export type GroupPos = "first" | "mid" | "last";

export interface Row {
  info: LineInfo;
  task: Task | null;
  day: Day | null;
  week: Week | null;
  /** Task ids of the blank-line group this line sits in (groups of 2+ tasks only). */
  group: string[] | null;
  groupPos: GroupPos | null;
}

export interface Analysis {
  doc: Document;
  /** rows[i] describes line i + 1 of the text. A final empty line (after the last newline) has no row. */
  rows: Row[];
}

const BACKLOG_RE = /^\s*backlog\s*$/i;

function row(info: LineInfo, extra: Partial<Row> = {}): Row {
  return { info, task: null, day: null, week: null, group: null, groupPos: null, ...extra };
}

/**
 * Describe each line of `text`. `known` is the tab's Document for this text
 * when available: its ids are the ones the rest of the app uses (after an
 * action, `tab.doc` keeps in-memory ids that a re-parse would not give back).
 */
export function analyse(text: string, known?: Document): Analysis {
  if (known && serializeDocument(known) === text) return fromLineMap(known);
  return walk(text, known ?? parseDocument(text));
}

/** The text is exactly `serializeDocument(doc)`: lineMap is aligned with it. */
function fromLineMap(doc: Document): Analysis {
  const tasks = new Map<string, Task>();
  const days = new Map<string, Day>();
  const weeks = new Map<string, Week>();
  const visit = (ls: Line[]) => {
    for (const l of ls) if (l.kind === "task") tasks.set(l.id, l);
  };
  visit(doc.preamble);
  if (doc.backlog) visit(doc.backlog.items);
  for (const w of doc.weeks) {
    weeks.set(w.id, w);
    visit(w.items);
    for (const d of w.days) {
      days.set(d.id, d);
      visit(d.items);
    }
  }
  const rows = lineMap(doc).map((info) => {
    const day = info.kind === "day" ? (days.get(info.id) ?? null) : null;
    return row(info, {
      task: info.kind === "task" ? (tasks.get(info.id) ?? null) : null,
      day,
      week: info.kind === "week" ? (weeks.get(info.id) ?? null) : null,
    });
  });
  markGroups(rows);
  return { doc, rows };
}

/** Walk the text with the parser's header rules, pulling items from `doc` in order. */
function walk(text: string, doc: Document): Analysis {
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  const rows: Row[] = [];
  let items: Line[] = doc.preamble;
  let ptr = 0;
  let section: string | null = null;
  let week: Week | null = null;
  let weekIdx = -1;
  let dayIdx = 0;
  let backlogSeen = false;

  for (const raw of lines) {
    if (!backlogSeen && doc.backlog && BACKLOG_RE.test(raw)) {
      backlogSeen = true;
      rows.push(row({ kind: "backlog", id: doc.backlog.id, section: "backlog" }));
      items = doc.backlog.items;
      ptr = 0;
      section = "backlog";
      week = null;
      continue;
    }
    if (parseWeekHeader(raw) !== null) {
      weekIdx++;
      week = doc.weeks[weekIdx] ?? null;
      dayIdx = 0;
      if (week) {
        rows.push(row({ kind: "week", id: week.id, section: null, date: week.monday }, { week }));
        items = week.items;
      } else {
        items = [];
      }
      ptr = 0;
      section = null;
      continue;
    }
    if (week && parseDayHeader(raw) !== null) {
      const day = week.days[dayIdx++] ?? null;
      if (day) {
        rows.push(row({ kind: "day", id: day.id, section: day.date, date: day.date }, { day, week }));
        items = day.items;
        section = day.date;
      } else {
        items = [];
      }
      ptr = 0;
      continue;
    }
    const item = items[ptr++];
    if (!item) {
      // Should not happen (the walk mirrors the parser); degrade to a free line.
      rows.push(row({ kind: raw.trim() ? "free" : "blank", id: `x${rows.length}`, section }));
      continue;
    }
    rows.push(row({ kind: item.kind, id: item.id, section }, { task: item.kind === "task" ? item : null }));
  }

  markGroups(rows);
  return { doc, rows };
}

/** Blank-line-separated runs of a section holding two tasks or more get a bracket. */
function markGroups(rows: Row[]): void {
  let run: number[] = [];
  const flush = () => {
    const taskIdx = run.filter((i) => rows[i]!.task);
    if (taskIdx.length >= 2) {
      const first = taskIdx[0]!;
      const last = taskIdx[taskIdx.length - 1]!;
      const ids = taskIdx.map((i) => rows[i]!.task!.id);
      for (let i = first; i <= last; i++) {
        const r = rows[i]!;
        r.group = ids;
        r.groupPos = i === first ? "first" : i === last ? "last" : "mid";
      }
    }
    run = [];
  };
  rows.forEach((r, i) => {
    const k = r.info.kind;
    if (k === "blank" || k === "backlog" || k === "week" || k === "day") flush();
    else run.push(i);
  });
  flush();
}

// ---------- task line spans ----------

export interface Span {
  from: number;
  to: number;
  cls: string;
  attrs?: Record<string, string>;
}

const DASH_RE = /^(\s*)-(\s+)/;
const STATUS_RE = /\/\/\s*(in\s*-?\s*progress\s*-?\s*today\s*-?\s*done|ip\s*-?\s*today\s*-?\s*done|iptd|today\s*-?\s*done|done\s*-?\s*today|done|in\s*-?\s*progress|doing|cancell?ed|to\s*-?\s*do)\s*$/i;
const PREFIX_RE = /^([A-Z][A-Z0-9]*)(-\d+)?(\s*)([:,])/;
const PREFIX_DASH_RE = /^([A-Z][A-Z0-9]+)(-)(?=[A-Za-z])/;
const DUR_DASH_RE = /^(.*?)(\s+-\s+)(\S+(?:\s+\S+)?)\s*$/;
const DUR_LOOSE_RE = /^(.*?)\s+(\d+(?:[.,]\d+)?\s*h(?:\d{1,2}(?:min|m)?)?|\d+\s*(?:min|m))\s*$/i;
const ANCHOR_RE = /(?:^|\s)((?:@|at\s+)(\d{1,2})(?:[:h](\d{2})?)?)(?=$|[\s,.;)])/i;

function statusClass(word: string): string {
  const w = word.toLowerCase().replace(/[\s-]/g, "");
  if (w === "done") return "done";
  if (TODAY_DONE_WORDS.includes(w)) return "todaydone";
  if (w === "inprogress" || w === "doing") return "inprogress";
  if (w === "cancelled" || w === "canceled") return "cancelled";
  return "todo";
}

/** Styled spans of a task line (offsets relative to the line start), plus its issue key. */
export function taskSpans(text: string): { spans: Span[]; key: string | null } {
  const spans: Span[] = [];
  const d = DASH_RE.exec(text);
  if (!d) return { spans, key: null };
  const dashAt = d[1]!.length;
  spans.push({ from: dashAt, to: dashAt + 1, cls: "cm-p-dash" });
  const bodyStart = d[0].length;

  // Status suffix → pill.
  let bodyEnd = text.trimEnd().length;
  const st = STATUS_RE.exec(text.slice(bodyStart));
  if (st) {
    const from = bodyStart + st.index;
    const to = text.trimEnd().length;
    spans.push({ from, to, cls: `cm-p-status spill ${statusClass(st[1]!)}` });
    spans.push({ from, to: from + 2, cls: "cm-p-slash" });
    bodyEnd = from;
    while (bodyEnd > bodyStart && /\s/.test(text[bodyEnd - 1]!)) bodyEnd--;
  }
  const body = text.slice(bodyStart, bodyEnd);

  // Project / key prefix.
  let key: string | null = null;
  let restStart = 0;
  const p = PREFIX_RE.exec(body);
  if (p) {
    const len = p[1]!.length + (p[2]?.length ?? 0);
    if (p[2]) {
      key = p[1]! + p[2];
      spans.push({ from: bodyStart, to: bodyStart + len, cls: "cm-p-key", attrs: { "data-key": key } });
    } else {
      spans.push({ from: bodyStart, to: bodyStart + len, cls: "cm-p-proj" });
    }
    const colon = len + p[3]!.length;
    spans.push({ from: bodyStart + colon, to: bodyStart + colon + 1, cls: "cm-p-punc" });
    restStart = p[0].length;
  } else {
    const q = PREFIX_DASH_RE.exec(body);
    if (q) {
      spans.push({ from: bodyStart, to: bodyStart + q[1]!.length, cls: "cm-p-proj" });
      spans.push({ from: bodyStart + q[1]!.length, to: bodyStart + q[0].length, cls: "cm-p-punc" });
      restStart = q[0].length;
    }
  }
  while (restStart < body.length && body[restStart] === " ") restStart++;

  // Priority: its spans, then the rest is read without it. `from` / `to` map
  // offsets of that shorter text back onto the line.
  const base = bodyStart + restStart;
  const prio = splitPriority(body.slice(restStart));
  const from = (i: number) => base + (prio.length && i >= prio.at ? i + prio.length : i);
  const to = (i: number) => base + (prio.length && i > prio.at ? i + prio.length : i);
  if (prio.priority !== null) {
    const seg = body.slice(restStart + prio.at, restStart + prio.at + prio.length);
    const p = base + prio.at + seg.search(/p/i);
    spans.push({ from: base + prio.at, to: p, cls: "cm-p-punc" });
    spans.push({ from: p, to: p + 2, cls: `cm-p-prio ppill p${prio.priority}` });
  }

  // Duration.
  const rest = prio.rest;
  let titleEnd = rest.length;
  const dash = DUR_DASH_RE.exec(rest);
  if (dash && parseDuration(dash[3]!) !== null) {
    const sepAt = dash[1]!.length;
    const durAt = sepAt + dash[2]!.length;
    spans.push({ from: from(sepAt), to: to(durAt), cls: "cm-p-punc" });
    spans.push({ from: from(durAt), to: to(durAt + dash[3]!.length), cls: "cm-p-dur" });
    titleEnd = sepAt;
  } else {
    const loose = DUR_LOOSE_RE.exec(rest);
    if (loose && parseDuration(loose[2]!) !== null) {
      const at = loose[0].lastIndexOf(loose[2]!);
      spans.push({ from: from(at), to: to(at + loose[2]!.length), cls: "cm-p-dur" });
      titleEnd = loose[1]!.length;
    }
  }

  // Title and time anchor.
  const title = rest.slice(0, titleEnd);
  if (title.length) spans.push({ from: from(0), to: to(titleEnd), cls: "cm-p-title" });
  const a = ANCHOR_RE.exec(title);
  if (a) {
    const h = parseInt(a[2]!, 10);
    const m = a[3] !== undefined ? parseInt(a[3], 10) : 0;
    if (h <= 23 && m <= 59) {
      const at = a.index + a[0].length - a[1]!.length;
      spans.push({ from: from(at), to: to(at + a[1]!.length), cls: "cm-p-anchor" });
    }
  }
  return { spans, key };
}

/** "Week 21/09/26" → span of the date part. */
export function weekDateSpan(text: string): Span | null {
  const m = /^(\s*week\s+)(\S.*?)\s*$/i.exec(text);
  if (!m) return null;
  return { from: m[1]!.length, to: m[1]!.length + m[2]!.length, cls: "cm-p-weekdate" };
}
