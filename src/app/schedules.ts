/**
 * The recurring-events file of a tab (planning.txt → planning.schedules.txt):
 * loading, autosave, external changes, and writing today's events into the
 * planning file once per day.
 */
import { reactive } from "vue";
import { applySchedules, eventBody, parseSchedules, schedulePathOf, SCHEDULES_TEMPLATE, type ScheduleEntry } from "@/core/schedule";
import { mondayOf, todayISO, weekdayOf } from "@/core/dates";
import { findWeek } from "@/core/ops";
import type { FileChange, PlanningStore, StoreFactory } from "@/storage/store";
import { sha256Hex } from "@/storage/store";
import { mutate, type TabState } from "./state";

export interface ScheduleState {
  path: string;
  store: PlanningStore;
  text: string;
  loaded: boolean;
  dirty: boolean;
  saving: boolean;
  /** Changed on disk while we had unsaved edits. */
  conflict: boolean;
  error: string | null;
  knownHashes: string[];
  saveTimer: ReturnType<typeof setTimeout> | null;
  unwatch: (() => void) | null;
}

export function createSchedules(factory: StoreFactory, planningPath: string): ScheduleState {
  const path = schedulePathOf(planningPath);
  return reactive({
    path,
    store: factory.open(path),
    text: "",
    loaded: false,
    dirty: false,
    saving: false,
    conflict: false,
    error: null,
    knownHashes: [],
    saveTimer: null,
    unwatch: null,
  }) as ScheduleState;
}

function remember(s: ScheduleState, hash: string): void {
  s.knownHashes.push(hash);
  if (s.knownHashes.length > 8) s.knownHashes.shift();
}

/** Parsed entries of a tab's schedules (empty until loaded). */
export function scheduleEntries(tab: TabState): ScheduleEntry[] {
  return tab.schedules?.loaded ? parseSchedules(tab.schedules.text).entries : [];
}

/** Load (creating the file with a short commented template if missing) and watch. */
export async function loadSchedules(tab: TabState): Promise<void> {
  const s = tab.schedules;
  if (!s) return;
  try {
    await s.store.createIfMissing(SCHEDULES_TEMPLATE);
    const text = await s.store.load();
    s.text = text;
    s.dirty = false;
    s.conflict = false;
    s.error = null;
    remember(s, await sha256Hex(text));
    s.loaded = true;
    if (!s.unwatch) s.unwatch = await s.store.watch((c) => void onExternalChange(tab, c));
  } catch (e) {
    s.error = String(e);
  }
}

async function onExternalChange(tab: TabState, change: FileChange): Promise<void> {
  const s = tab.schedules;
  if (!s || !change.exists || s.knownHashes.includes(change.hash)) return;
  if (s.dirty || s.saving) {
    s.conflict = true;
    return;
  }
  await reloadSchedules(tab);
}

export async function reloadSchedules(tab: TabState): Promise<void> {
  const s = tab.schedules;
  if (!s) return;
  const before = parseSchedules(s.text).entries;
  try {
    const text = await s.store.load();
    s.text = text;
    s.dirty = false;
    s.conflict = false;
    remember(s, await sha256Hex(text));
    addNewEventsToToday(tab, before);
  } catch (e) {
    s.error = String(e);
  }
}

/** Text typed in the Schedules editor. */
export function setScheduleText(tab: TabState, text: string): void {
  const s = tab.schedules;
  if (!s || text === s.text) return;
  s.text = text;
  s.dirty = true;
  if (s.saveTimer) clearTimeout(s.saveTimer);
  s.saveTimer = setTimeout(() => void saveSchedulesNow(tab), 300);
}

export async function saveSchedulesNow(tab: TabState): Promise<void> {
  const s = tab.schedules;
  if (!s) return;
  if (s.saveTimer) {
    clearTimeout(s.saveTimer);
    s.saveTimer = null;
  }
  if (!s.dirty || s.conflict) return;
  s.saving = true;
  const text = s.text;
  try {
    remember(s, await sha256Hex(text));
    remember(s, await s.store.save(text));
    if (s.text === text) s.dirty = false;
    s.error = null;
  } catch (e) {
    s.error = `Save failed: ${e}`;
  } finally {
    s.saving = false;
  }
}

/** Resolve a conflict by writing ours over the disk version. */
export async function keepMySchedules(tab: TabState): Promise<void> {
  if (!tab.schedules) return;
  tab.schedules.conflict = false;
  await saveSchedulesNow(tab);
}

// ----- writing events into the planning file -----

/**
 * Write today's events into the planning file, once per (file, day): an event
 * deleted by hand is not added back. Waits until today's week exists in the
 * file. Called on load and on every clock tick.
 */
export function ensureTodaySchedules(tab: TabState, date: string, applied: Record<string, string>): void {
  const s = tab.schedules;
  if (!tab.loaded || tab.missing || tab.conflict || !s?.loaded) return;
  if (applied[tab.path] === date) return;
  if (!findWeek(tab.doc, mondayOf(date))) return;
  const entries = parseSchedules(s.text).entries;
  mutate(tab, (d) => applySchedules(d, entries, date));
  applied[tab.path] = date;
}

const entryKey = (e: ScheduleEntry) => `${eventBody(e)}|${e.days.join("")}`;

/**
 * After the schedules changed (leaving the Schedules tab, or a reload from
 * disk): events that are new and happen today are added to today right away
 * when today was already filled in.
 */
export function addNewEventsToToday(tab: TabState, before: ScheduleEntry[], date = todayISO()): void {
  const s = tab.schedules;
  if (!s || !tab.loaded || tab.missing) return;
  const old = new Set(before.map(entryKey));
  const wd = weekdayOf(date);
  const added = parseSchedules(s.text).entries.filter((e) => !old.has(entryKey(e)) && e.days.includes(wd));
  if (added.length) mutate(tab, (d) => applySchedules(d, added, date));
}
