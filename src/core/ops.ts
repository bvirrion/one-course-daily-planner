/**
 * Mutating operations on a Document. Every function mutates `doc` in place;
 * the app layer snapshots for undo before calling them.
 */
import type { Backlog, Day, Document, Line, Status, Target, Task, Week } from "./model";
import { STATUS_LABEL, isTask } from "./model";
import { addDays, mondayOf, nextWorkingDay, weekdayOf, DEFAULT_WORKING_DAYS } from "./dates";
import { freshId } from "./ids";
import { parseBody, splitStatus } from "./parse";
import { canonicalBody } from "./serialize";

// ---------- lookup ----------

export interface Located {
  task: Task;
  items: Line[];
  index: number;
  /** Where the task lives; null for the preamble or week-level lines. */
  target: Target | null;
}

function* containers(doc: Document): Generator<{ items: Line[]; target: Target | null }> {
  yield { items: doc.preamble, target: null };
  if (doc.backlog) yield { items: doc.backlog.items, target: { type: "backlog" } };
  for (const w of doc.weeks) {
    yield { items: w.items, target: null };
    for (const d of w.days) yield { items: d.items, target: { type: "day", date: d.date } };
  }
}

export function findTask(doc: Document, id: string): Located | null {
  for (const c of containers(doc)) {
    const index = c.items.findIndex((l) => l.kind === "task" && l.id === id);
    if (index !== -1) return { task: c.items[index] as Task, items: c.items, index, target: c.target };
  }
  return null;
}

export function findDay(doc: Document, date: string): Day | null {
  for (const w of doc.weeks) for (const d of w.days) if (d.date === date) return d;
  return null;
}

export function findWeek(doc: Document, monday: string): Week | null {
  return doc.weeks.find((w) => w.monday === monday) ?? null;
}

export function containerFor(doc: Document, target: Target): Line[] | null {
  if (target.type === "backlog") return doc.backlog?.items ?? null;
  return findDay(doc, target.date)?.items ?? null;
}

export function tasksIn(items: Line[]): Task[] {
  return items.filter(isTask);
}

export function* allTasks(doc: Document): Generator<{ task: Task; target: Target | null }> {
  for (const c of containers(doc)) for (const l of c.items) if (isTask(l)) yield { task: l, target: c.target };
}

// ---------- layout helpers ----------

function isBlank(l: Line | undefined): boolean {
  return l?.kind === "blank";
}

function blank(): Line {
  return { kind: "blank", id: freshId("b") };
}

/** Index just after the last non-blank item; -1 when there is no content. */
function contentEnd(items: Line[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (!isBlank(items[i])) return i + 1;
  return -1;
}

function hasContent(items: Line[]): boolean {
  return contentEnd(items) !== -1;
}

/** Last container in file order (its trailing blanks are not needed). */
function lastContainer(doc: Document): Line[] {
  const w = doc.weeks[doc.weeks.length - 1];
  if (w) {
    const d = w.days[w.days.length - 1];
    return d ? d.items : w.items;
  }
  if (doc.backlog) return doc.backlog.items;
  return doc.preamble;
}

function ensureTrailingBlanks(doc: Document, items: Line[], n = 1): void {
  if (items === lastContainer(doc)) return;
  let count = 0;
  for (let i = items.length - 1; i >= 0 && isBlank(items[i]); i--) count++;
  for (; count < n; count++) items.push(blank());
}

/** Insert a task at the end of a container's content (before trailing blanks). */
function appendToContent(doc: Document, items: Line[], line: Line): void {
  const end = contentEnd(items);
  if (end === -1) {
    // Empty container: [blank, line, ...existing blanks]
    if (items.length === 0 || !isBlank(items[0])) items.unshift(blank());
    // Keep the existing trailing separation (e.g. three blanks before the next week).
    if (items.length > 1) items.splice(1, 0, line, blank());
    else items.splice(1, 0, line);
  } else {
    items.splice(end, 0, line);
  }
  ensureTrailingBlanks(doc, items);
}

/** Insert a task after the last task of the same project, else as a new group at the end. */
function insertGrouped(doc: Document, items: Line[], task: Task): void {
  if (task.project) {
    let last = -1;
    items.forEach((l, i) => {
      if (isTask(l) && l.project === task.project) last = i;
    });
    if (last !== -1) {
      items.splice(last + 1, 0, task);
      ensureTrailingBlanks(doc, items);
      return;
    }
  }
  const end = contentEnd(items);
  if (end === -1) {
    appendToContent(doc, items, task);
    return;
  }
  items.splice(end, 0, blank(), task);
  ensureTrailingBlanks(doc, items);
}

// ---------- structure ----------

export function ensureBacklog(doc: Document): Backlog {
  if (doc.backlog) return doc.backlog;
  const b: Backlog = { kind: "backlog", id: "backlog", raw: null, items: [blank()] };
  doc.backlog = b;
  ensureTrailingBlanks(doc, b.items, 3);
  return b;
}

function makeDay(monday: string, weekday: number): Day {
  const date = addDays(monday, weekday);
  return { kind: "day", id: freshId("d"), raw: null, weekday, date, items: [blank()] };
}

/** Find or create the week whose Monday is `monday`; new weeks get all seven days. */
export function ensureWeek(doc: Document, monday: string): Week {
  const existing = findWeek(doc, monday);
  if (existing) return existing;
  const w: Week = { kind: "week", id: freshId("w"), raw: null, monday, items: [blank()], days: [] };
  for (let i = 0; i < 7; i++) w.days.push(makeDay(monday, i));
  // Newest first.
  let at = doc.weeks.findIndex((x) => x.monday < monday);
  if (at === -1) at = doc.weeks.length;
  doc.weeks.splice(at, 0, w);
  // Separation from whatever precedes it.
  if (at > 0) {
    const prev = doc.weeks[at - 1]!;
    const prevLast = prev.days[prev.days.length - 1];
    ensureTrailingBlanks(doc, prevLast ? prevLast.items : prev.items, 3);
  } else if (doc.backlog) {
    ensureTrailingBlanks(doc, doc.backlog.items, 3);
  }
  // Separation from what follows.
  const last = w.days[w.days.length - 1]!;
  ensureTrailingBlanks(doc, last.items, 3);
  return w;
}

/** Find or create the day for `date` (creating its week if needed). */
export function ensureDay(doc: Document, date: string): Day {
  const existing = findDay(doc, date);
  if (existing) return existing;
  const w = ensureWeek(doc, mondayOf(date));
  const found = findDay(doc, date);
  if (found) return found;
  const wd = weekdayOf(date);
  const d = makeDay(w.monday, wd);
  let at = w.days.findIndex((x) => x.weekday > wd);
  if (at === -1) at = w.days.length;
  w.days.splice(at, 0, d);
  const prev = at > 0 ? w.days[at - 1]! : null;
  ensureTrailingBlanks(doc, prev ? prev.items : w.items, 1);
  ensureTrailingBlanks(doc, d.items, at === w.days.length - 1 ? 3 : 1);
  return d;
}

/**
 * Monday for a "new week": the current week if the file does not have it yet,
 * otherwise the week after the newest existing one.
 */
export function nextWeekMonday(doc: Document, today: string): string {
  const current = mondayOf(today);
  if (!findWeek(doc, current)) return current;
  const newest = doc.weeks[0]!;
  return addDays(newest.monday > current ? newest.monday : current, 7);
}

/** Make sure every day/backlog container has a leading blank when it has content and a trailing separator. */
export function tidyContainers(doc: Document): void {
  const fix = (items: Line[]) => {
    if (hasContent(items) && !isBlank(items[0])) items.unshift(blank());
    // Collapse runs of more than one blank inside the content.
    const end = contentEnd(items);
    for (let i = end - 1; i > 0; i--) {
      if (isBlank(items[i]) && isBlank(items[i - 1])) items.splice(i, 1);
    }
    ensureTrailingBlanks(doc, items, 1);
  };
  if (doc.backlog) fix(doc.backlog.items);
  for (const w of doc.weeks) for (const d of w.days) fix(d.items);
}

export function newWeek(doc: Document, today: string): Week {
  return ensureWeek(doc, nextWeekMonday(doc, today));
}

// ---------- tasks ----------

export function makeTask(body: string, status: Status = "todo"): Task {
  const parsed = parseBody(body);
  return { kind: "task", id: freshId("t"), raw: null, body: body.trim(), status, ...parsed };
}

export function setStatus(doc: Document, id: string, status: Status): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  loc.task.status = status;
  loc.task.raw = null;
  if (status === "done") completeEarlierCopies(doc, loc);
  return true;
}

/** Cycle To Do → In Progress → In Progress Today Done → Done → To Do. */
export function cycleStatus(doc: Document, id: string): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const next: Record<Status, Status> = { todo: "inprogress", inprogress: "todaydone", todaydone: "done", done: "todo", cancelled: "todo" };
  return setStatus(doc, id, next[loc.task.status]);
}

export function toggleStatus(doc: Document, id: string, status: Status): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  return setStatus(doc, id, loc.task.status === status ? "todo" : status);
}

/** Replace the whole body (prefix + title + duration) as typed by the user. */
export function setBody(doc: Document, id: string, body: string): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const t = loc.task;
  Object.assign(t, parseBody(body));
  t.body = body.trim();
  t.raw = null;
  return true;
}

/**
 * Replace the whole line as typed (without the leading "- "): prefix, text,
 * duration and an optional `// Status` suffix. An unrecognised `// …` suffix
 * is dropped and the status is kept.
 */
export function setLine(doc: Document, id: string, text: string): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const t = loc.task;
  const { body, status } = splitStatus(text.trim(), true);
  Object.assign(t, parseBody(body));
  t.body = body.trim();
  if (status !== null) t.status = status;
  t.raw = null;
  if (status === "done") completeEarlierCopies(doc, loc);
  return true;
}

/** Full editable text of a task line (without the leading "- "). */
export function lineText(t: Task): string {
  return t.status === "todo" ? t.body : `${t.body}  // ${STATUS_LABEL[t.status]}`;
}

export function setDuration(doc: Document, id: string, minutes: number | null): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const t = loc.task;
  t.duration = minutes;
  t.body = canonicalBody(t);
  t.raw = null;
  return true;
}

/** Set (1–5) or remove (null) the priority; the body is rewritten in canonical form. */
export function setPriority(doc: Document, id: string, priority: number | null): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const t = loc.task;
  if (t.priority === priority) return false;
  t.priority = priority;
  t.body = canonicalBody(t);
  t.raw = null;
  return true;
}

export interface AddOptions {
  /** Insert right after this task id (same container). */
  afterId?: string;
  status?: Status;
}

/** Add a task to a target. Returns the new task. */
export function addTask(doc: Document, target: Target, body: string, opts: AddOptions = {}): Task {
  const task = makeTask(body, opts.status);
  const items = target.type === "backlog" ? ensureBacklog(doc).items : ensureDay(doc, target.date).items;
  if (opts.afterId) {
    const i = items.findIndex((l) => l.id === opts.afterId);
    if (i !== -1) {
      items.splice(i + 1, 0, task);
      ensureTrailingBlanks(doc, items);
      return task;
    }
  }
  appendToContent(doc, items, task);
  return task;
}

/**
 * Insert tasks as a new group at the top of a day (the day is created when its
 * week exists; returns false, adding nothing, when the week is missing).
 */
export function addGroupAtTop(doc: Document, date: string, tasks: Task[]): boolean {
  if (!tasks.length || !findWeek(doc, mondayOf(date))) return false;
  const items = ensureDay(doc, date).items;
  const first = items.findIndex((l) => !isBlank(l));
  if (first === -1) {
    for (const t of tasks) appendToContent(doc, items, t);
    return true;
  }
  items.splice(first, 0, ...tasks, blank());
  return true;
}

/** Remove a task. Also removes a blank line that would otherwise leave an empty group. */
export function deleteTask(doc: Document, id: string): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  loc.items.splice(loc.index, 1);
  collapseDoubleBlank(loc.items, loc.index);
  return true;
}

/** After removing item at `i`, merge two adjacent blanks that resulted. */
function collapseDoubleBlank(items: Line[], i: number): void {
  if (i > 0 && i < items.length && isBlank(items[i - 1]) && isBlank(items[i])) items.splice(i, 1);
}

/** Move a task to a target; it joins the group of its project or starts a new group. */
export function moveTask(doc: Document, id: string, target: Target): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  if (sameTarget(loc.target, target)) return false;
  loc.items.splice(loc.index, 1);
  collapseDoubleBlank(loc.items, loc.index);
  const items = target.type === "backlog" ? ensureBacklog(doc).items : ensureDay(doc, target.date).items;
  insertGrouped(doc, items, loc.task);
  return true;
}

/** Move a task to an explicit index among the *lines* of a target (drag and drop). */
export function moveTaskToIndex(doc: Document, id: string, target: Target, lineIndex: number): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const items = target.type === "backlog" ? ensureBacklog(doc).items : ensureDay(doc, target.date).items;
  let index = lineIndex;
  if (items === loc.items && loc.index < index) index -= 1;
  loc.items.splice(loc.index, 1);
  if (items !== loc.items) collapseDoubleBlank(loc.items, loc.index);
  index = Math.max(0, Math.min(index, items.length));
  items.splice(index, 0, loc.task);
  if (!hasContent(items.slice(0, index)) && index > 0 && !isBlank(items[0])) items.unshift(blank());
  ensureTrailingBlanks(doc, items);
  return true;
}

/** Move a task up (-1) or down (+1) among the tasks of its container, crossing blanks. */
export function reorderTask(doc: Document, id: string, delta: -1 | 1): boolean {
  const loc = findTask(doc, id);
  if (!loc) return false;
  const { items, index } = loc;
  let j = index + delta;
  while (j >= 0 && j < items.length && !isTask(items[j]!)) j += delta;
  if (j < 0 || j >= items.length) return false;
  const other = items[j]!;
  items[j] = loc.task;
  items[index] = other;
  return true;
}

function sameTarget(a: Target | null, b: Target): boolean {
  if (!a) return false;
  if (a.type === "backlog" && b.type === "backlog") return true;
  return a.type === "day" && b.type === "day" && a.date === b.date;
}

// ---------- rollover ----------
//
// To Do tasks move to the target day. In Progress tasks stay where they are (their
// duration records the time worked that day) and a copy without duration, To Do
// (it is not started yet on the new day), goes to the target day. Done and
// Cancelled stay. Marking a copy Done marks the earlier In Progress copies Done too. Copies are recognised by their
// key (WEB-8), else by project + title, since ids are never written to the file.

const normTitle = (s: string) => s.trim().replace(/\s+/g, " ");

/** Unfinished work that stays on its day and is copied forward at roll over. */
function carries(t: Task): boolean {
  return t.status === "inprogress" || t.status === "todaydone";
}

/** Whether two tasks are the same piece of work on different days. */
export function sameWork(a: Task, b: Task): boolean {
  if (a.key !== null || b.key !== null) return a.key === b.key;
  return a.project === b.project && normTitle(a.title) === normTitle(b.title);
}

function* dayTasks(doc: Document): Generator<{ task: Task; date: string }> {
  for (const w of doc.weeks) for (const d of w.days) for (const t of tasksIn(d.items)) yield { task: t, date: d.date };
}

function carriedLater(doc: Document, task: Task, date: string): boolean {
  for (const x of dayTasks(doc)) if (x.date > date && sameWork(x.task, task)) return true;
  return false;
}

function completeEarlierCopies(doc: Document, loc: Located): void {
  if (loc.target?.type !== "day") return;
  const date = loc.target.date;
  for (const x of dayTasks(doc)) {
    if (x.date < date && carries(x.task) && sameWork(x.task, loc.task)) {
      x.task.status = "done";
      x.task.raw = null;
    }
  }
}

/** To Do tasks, plus In Progress tasks not already carried to a later day. */
export function rollableTasksOf(doc: Document, day: Day): Task[] {
  return tasksIn(day.items).filter(
    (t) => t.status === "todo" || (carries(t) && !carriedLater(doc, t, day.date)),
  );
}

export function rolloverTarget(date: string, workingDays: number[] = DEFAULT_WORKING_DAYS): string {
  return nextWorkingDay(date, workingDays);
}

/** Rollover destinations: the next working day, plus the next calendar day when that differs (Friday → Saturday). */
export function rolloverTargets(date: string, workingDays: number[] = DEFAULT_WORKING_DAYS): string[] {
  const next = rolloverTarget(date, workingDays);
  const tomorrow = addDays(date, 1);
  return next === tomorrow ? [next] : [next, tomorrow];
}

/** Roll the day over to `to` (default: next working day). Returns the number of tasks moved or carried. */
export function rolloverDay(
  doc: Document,
  date: string,
  workingDays: number[] = DEFAULT_WORKING_DAYS,
  to: string = rolloverTarget(date, workingDays),
): number {
  const day = findDay(doc, date);
  if (!day) return 0;
  let n = 0;
  for (const t of rollableTasksOf(doc, day)) if (rollTask(doc, t, to)) n++;
  return n;
}

/**
 * To Do → move to `to`; In Progress (or In Progress Today Done) → stays, a copy
 * without duration, To Do, goes to `to` (unless `to` already has it).
 */
function rollTask(doc: Document, t: Task, to: string): boolean {
  if (t.status === "todo") return moveTask(doc, t.id, { type: "day", date: to });
  if (!carries(t)) return false;
  const dest = ensureDay(doc, to);
  if (tasksIn(dest.items).some((x) => x !== t && sameWork(x, t))) return false;
  insertGrouped(doc, dest.items, makeTask(canonicalBody({ ...t, duration: null })));
  return true;
}

// ---------- bulk (checked lines) ----------

/** Existing tasks among `ids`, in file order. */
function inFileOrder(doc: Document, ids: string[]): Task[] {
  const want = new Set(ids);
  const out: Task[] = [];
  for (const { task } of allTasks(doc)) if (want.has(task.id)) out.push(task);
  return out;
}

export function setStatusMany(doc: Document, ids: string[], status: Status): number {
  let n = 0;
  for (const t of inFileOrder(doc, ids)) if (setStatus(doc, t.id, status)) n++;
  return n;
}

export function setPriorityMany(doc: Document, ids: string[], priority: number | null): number {
  let n = 0;
  for (const t of inFileOrder(doc, ids)) if (setPriority(doc, t.id, priority)) n++;
  return n;
}

export function moveTasks(doc: Document, ids: string[], target: Target): number {
  let n = 0;
  for (const t of inFileOrder(doc, ids)) if (moveTask(doc, t.id, target)) n++;
  return n;
}

/** Roll the given tasks to `to` with the rollover rule (Done / Cancelled are left alone). */
export function rollTasks(doc: Document, ids: string[], to: string): number {
  let n = 0;
  for (const t of inFileOrder(doc, ids)) if (rollTask(doc, t, to)) n++;
  return n;
}

export function deleteTasks(doc: Document, ids: string[]): number {
  let n = 0;
  for (const t of inFileOrder(doc, ids)) if (deleteTask(doc, t.id)) n++;
  return n;
}
