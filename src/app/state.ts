/**
 * Per-tab state: one planning file, its parsed Document, undo/redo, autosave
 * and external-change handling.
 */
import { reactive } from "vue";
import type { Document, Status, Target } from "@/core/model";
import { emptyDocument } from "@/core/model";
import { parseDocument } from "@/core/parse";
import { serializeDocument } from "@/core/serialize";
import * as ops from "@/core/ops";
import { mondayOf, todayISO } from "@/core/dates";
import type { FileChange, PlanningStore } from "@/storage/store";
import { sha256Hex } from "@/storage/store";
import type { ScheduleState } from "./schedules";

export interface TabState {
  id: string;
  path: string;
  title: string;
  store: PlanningStore;
  doc: Document;
  /** Last text we produced (what should be on disk once saved). */
  text: string;
  /** Hashes of contents we wrote or loaded recently (self-write suppression). */
  knownHashes: string[];
  dirty: boolean;
  saving: boolean;
  missing: boolean;
  loaded: boolean;
  error: string | null;
  /** Set when the file changed on disk while we had unsaved changes. */
  conflict: boolean;
  undo: string[];
  redo: string[];
  selectedId: string | null;
  editingId: string | null;
  /** Day (ISO date) or "backlog" that keyboard commands apply to. */
  focusTarget: Target;
  search: string;
  showSearch: boolean;
  /** A new-task input being typed, not yet in the document. */
  draft: { target: Target; afterId: string | null } | null;
  /** Task ids whose checkbox is ticked (bulk actions). Pruned on every re-parse. */
  checked: string[];
  /** Day shown in view mode (ISO date). */
  viewDate: string;
  /** The recurring-events file next to this planning file. */
  schedules: ScheduleState | null;
  unwatch: (() => void) | null;
  saveTimer: ReturnType<typeof setTimeout> | null;
}

let tabCounter = 0;

export function createTab(store: PlanningStore): TabState {
  tabCounter += 1;
  return reactive({
    id: `tab${tabCounter}`,
    path: store.path,
    title: store.title,
    store,
    doc: emptyDocument(),
    text: "",
    knownHashes: [],
    dirty: false,
    saving: false,
    missing: false,
    loaded: false,
    error: null,
    conflict: false,
    undo: [],
    redo: [],
    selectedId: null,
    editingId: null,
    focusTarget: { type: "day", date: todayISO() },
    search: "",
    showSearch: false,
    draft: null,
    checked: [],
    viewDate: todayISO(),
    schedules: null,
    unwatch: null,
    saveTimer: null,
  }) as TabState;
}

/** Content of a brand-new planning file: a Backlog block and the current week. */
export function initialFileText(today = todayISO()): string {
  const doc = emptyDocument();
  ops.ensureBacklog(doc);
  ops.ensureWeek(doc, mondayOf(today));
  return serializeDocument(doc);
}

function remember(tab: TabState, hash: string): void {
  tab.knownHashes.push(hash);
  if (tab.knownHashes.length > 8) tab.knownHashes.shift();
}

export async function loadTab(tab: TabState): Promise<void> {
  try {
    if (!(await tab.store.exists())) {
      tab.missing = true;
      tab.loaded = true;
      return;
    }
    const text = await tab.store.load();
    applyText(tab, text);
    remember(tab, await sha256Hex(text));
    tab.missing = false;
    tab.error = null;
    tab.loaded = true;
    if (!tab.unwatch) tab.unwatch = await tab.store.watch((c) => void onExternalChange(tab, c));
  } catch (e) {
    tab.error = String(e);
    tab.loaded = true;
  }
}

/** Create the file (with a default skeleton) and load it. */
export async function createTabFile(tab: TabState): Promise<void> {
  await tab.store.createIfMissing(initialFileText());
  tab.missing = false;
  await loadTab(tab);
}

function applyText(tab: TabState, text: string): void {
  tab.doc = parseDocument(text);
  tab.text = text;
  tab.dirty = false;
  tab.conflict = false;
  pruneChecked(tab);
}

/** Drop checked ids that no longer exist (after a re-parse or a delete). */
export function pruneChecked(tab: TabState): void {
  if (!tab.checked.length) return;
  const alive = tab.checked.filter((id) => ops.findTask(tab.doc, id));
  if (alive.length !== tab.checked.length) tab.checked = alive;
}

async function onExternalChange(tab: TabState, change: FileChange): Promise<void> {
  if (!change.exists) {
    tab.missing = true;
    return;
  }
  if (tab.knownHashes.includes(change.hash)) return; // our own write
  if (tab.dirty || tab.saving) {
    tab.conflict = true;
    return;
  }
  await reloadFromDisk(tab);
}

export async function reloadFromDisk(tab: TabState): Promise<void> {
  try {
    const text = await tab.store.load();
    const selected = tab.selectedId;
    applyText(tab, text);
    remember(tab, await sha256Hex(text));
    tab.missing = false;
    tab.error = null;
    // Keep the selection when the same line still exists.
    tab.selectedId = selected && ops.findTask(tab.doc, selected) ? selected : null;
    tab.editingId = null;
  } catch (e) {
    tab.error = String(e);
  }
}

/** Resolve a conflict by writing our version over the disk one (the disk one goes to .bak). */
export async function keepMine(tab: TabState): Promise<void> {
  tab.conflict = false;
  await saveNow(tab);
}

export function scheduleSave(tab: TabState): void {
  if (tab.saveTimer) clearTimeout(tab.saveTimer);
  tab.saveTimer = setTimeout(() => void saveNow(tab), 300);
}

export async function saveNow(tab: TabState): Promise<void> {
  if (tab.saveTimer) {
    clearTimeout(tab.saveTimer);
    tab.saveTimer = null;
  }
  if (!tab.dirty || tab.conflict) return;
  tab.saving = true;
  const text = tab.text;
  try {
    const hash = await tab.store.save(text);
    remember(tab, hash);
    remember(tab, await sha256Hex(text));
    if (tab.text === text) tab.dirty = false;
    tab.error = null;
    tab.missing = false;
  } catch (e) {
    tab.error = `Save failed: ${e}`;
  } finally {
    tab.saving = false;
  }
}

/** Run a mutating operation with undo support and autosave. */
export function mutate<T>(tab: TabState, fn: (doc: Document) => T): T {
  const before = tab.text;
  const result = fn(tab.doc);
  const after = serializeDocument(tab.doc);
  if (after !== before) {
    pushUndo(tab, before);
    tab.text = after;
    tab.dirty = true;
    pruneChecked(tab);
    scheduleSave(tab);
  }
  return result;
}

function pushUndo(tab: TabState, before: string): void {
  tab.undo.push(before);
  if (tab.undo.length > 200) tab.undo.shift();
  tab.redo = [];
  lastTypedAt = 0;
}

/** Time of the last text-editor edit, to coalesce a typing burst into one undo step. */
let lastTypedAt = 0;
const TYPING_BURST_MS = 700;

/**
 * Apply text typed in the text editor: re-parse, autosave, and one undo step per
 * typing burst (edits less than 700 ms apart share a step).
 */
export function setText(tab: TabState, text: string, now = Date.now()): void {
  if (text === tab.text) return;
  const before = tab.text;
  const burst = now - lastTypedAt < TYPING_BURST_MS;
  if (!burst) pushUndo(tab, before);
  lastTypedAt = now;
  const selected = tab.selectedId;
  tab.doc = parseDocument(text);
  tab.text = text;
  tab.dirty = true;
  tab.selectedId = selected && ops.findTask(tab.doc, selected) ? selected : null;
  pruneChecked(tab);
  scheduleSave(tab);
}

/** Replace the whole document text (undo/redo, debug tooling). */
export function restore(tab: TabState, text: string): void {
  const selected = tab.selectedId;
  tab.doc = parseDocument(text);
  tab.text = text;
  tab.dirty = true;
  tab.selectedId = selected && ops.findTask(tab.doc, selected) ? selected : null;
  tab.editingId = null;
  pruneChecked(tab);
  scheduleSave(tab);
}

export function undo(tab: TabState): boolean {
  const prev = tab.undo.pop();
  if (prev === undefined) return false;
  tab.redo.push(tab.text);
  restore(tab, prev);
  return true;
}

export function redo(tab: TabState): boolean {
  const next = tab.redo.pop();
  if (next === undefined) return false;
  tab.undo.push(tab.text);
  restore(tab, next);
  return true;
}

// ---------- convenience wrappers used by the UI ----------

export const actions = {
  setStatus: (tab: TabState, id: string, status: Status) => mutate(tab, (d) => ops.setStatus(d, id, status)),
  toggleStatus: (tab: TabState, id: string, status: Status) => mutate(tab, (d) => ops.toggleStatus(d, id, status)),
  cycleStatus: (tab: TabState, id: string) => mutate(tab, (d) => ops.cycleStatus(d, id)),
  setBody: (tab: TabState, id: string, body: string) => mutate(tab, (d) => ops.setBody(d, id, body)),
  setLine: (tab: TabState, id: string, text: string) => mutate(tab, (d) => ops.setLine(d, id, text)),
  setDuration: (tab: TabState, id: string, minutes: number | null) => mutate(tab, (d) => ops.setDuration(d, id, minutes)),
  addTask: (tab: TabState, target: Target, body: string, afterId?: string) =>
    mutate(tab, (d) => ops.addTask(d, target, body, { afterId })),
  deleteTask: (tab: TabState, id: string) => mutate(tab, (d) => ops.deleteTask(d, id)),
  moveTask: (tab: TabState, id: string, target: Target) => mutate(tab, (d) => ops.moveTask(d, id, target)),
  moveTaskToIndex: (tab: TabState, id: string, target: Target, index: number) =>
    mutate(tab, (d) => ops.moveTaskToIndex(d, id, target, index)),
  reorder: (tab: TabState, id: string, delta: -1 | 1) => mutate(tab, (d) => ops.reorderTask(d, id, delta)),
  rollover: (tab: TabState, date: string, workingDays: number[], to?: string) =>
    mutate(tab, (d) => ops.rolloverDay(d, date, workingDays, to)),
  setStatusMany: (tab: TabState, ids: string[], status: Status) => mutate(tab, (d) => ops.setStatusMany(d, ids, status)),
  setPriorityMany: (tab: TabState, ids: string[], priority: number | null) => mutate(tab, (d) => ops.setPriorityMany(d, ids, priority)),
  moveTasks: (tab: TabState, ids: string[], target: Target) => mutate(tab, (d) => ops.moveTasks(d, ids, target)),
  rollTasks: (tab: TabState, ids: string[], to: string) => mutate(tab, (d) => ops.rollTasks(d, ids, to)),
  deleteTasks: (tab: TabState, ids: string[]) => mutate(tab, (d) => ops.deleteTasks(d, ids)),
  newWeek: (tab: TabState) => mutate(tab, (d) => ops.newWeek(d, todayISO())),
  ensureDay: (tab: TabState, date: string) => mutate(tab, (d) => ops.ensureDay(d, date)),
  ensureWeek: (tab: TabState, monday: string) => mutate(tab, (d) => ops.ensureWeek(d, monday)),
  ensureBacklog: (tab: TabState) => mutate(tab, (d) => ops.ensureBacklog(d)),
};
