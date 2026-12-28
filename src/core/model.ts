/**
 * Data model for a planning document. Pure TypeScript, no DOM, no Tauri.
 *
 * Everything that was read from disk keeps its `raw` line so that lines the
 * app did not touch are re-emitted byte-for-byte (see serialize.ts).
 */

/**
 * `todaydone` = "In Progress Today Done": still in progress, but today's share
 * of the work is done. It counts as done for the day and rolls over like In
 * Progress (a copy goes to the next day).
 */
export type Status = "todo" | "inprogress" | "todaydone" | "done" | "cancelled";

export const STATUS_LABEL: Record<Status, string> = {
  todo: "To Do",
  inprogress: "In Progress",
  todaydone: "In Progress Today Done",
  done: "Done",
  cancelled: "Cancelled",
};

export const STATUS_ORDER: Status[] = ["todo", "inprogress", "todaydone", "done", "cancelled"];

export interface Task {
  kind: "task";
  id: string;
  /** Original line, or null for a task created in the app. */
  raw: string | null;
  /** Text between "- " and the status suffix (trimmed). Regenerated only when the body is edited. */
  body: string;
  /** Project prefix, e.g. "OPS" (null when the line has no recognised prefix). */
  project: string | null;
  /** Full issue key when numbered, e.g. "OPS-42"; null otherwise. */
  key: string | null;
  /** Title without prefix and without duration. */
  title: string;
  /** Duration in minutes, or null. */
  duration: number | null;
  /** Time anchor "HH:MM" parsed from the title, or null. */
  anchor: string | null;
  /** Priority 1 (most important) … 5 written as " - P1" after the title, or null (counts as 5). */
  priority: number | null;
  status: Status;
}

export interface FreeLine {
  kind: "free";
  id: string;
  raw: string;
}

export interface Blank {
  kind: "blank";
  id: string;
}

export type Line = Task | FreeLine | Blank;

export interface Day {
  kind: "day";
  id: string;
  /** Original header line (e.g. "Monday"), or null when created in the app. */
  raw: string | null;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  /** ISO date "YYYY-MM-DD", derived from the week header. */
  date: string;
  items: Line[];
}

export interface Week {
  kind: "week";
  id: string;
  raw: string | null;
  /** ISO date of the Monday. */
  monday: string;
  /** Lines between the week header and the first day header (usually one blank). */
  items: Line[];
  days: Day[];
}

export interface Backlog {
  kind: "backlog";
  id: string;
  raw: string | null;
  items: Line[];
}

export interface Document {
  /** Lines before the first recognised header. */
  preamble: Line[];
  backlog: Backlog | null;
  /** Newest first, as in the file. */
  weeks: Week[];
}

/** A location a task can be moved to. */
export type Target =
  | { type: "backlog" }
  | { type: "day"; date: string };

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function emptyDocument(): Document {
  return { preamble: [], backlog: null, weeks: [] };
}

export function isTask(l: Line): l is Task {
  return l.kind === "task";
}

/** Priority of a task without one. */
export const DEFAULT_PRIORITY = 5;

/** Effective priority: the written one, else P5. */
export function priorityOf(t: Pick<Task, "priority">): number {
  return t.priority ?? DEFAULT_PRIORITY;
}

export function isOpen(t: Task): boolean {
  return t.status === "todo" || t.status === "inprogress";
}
