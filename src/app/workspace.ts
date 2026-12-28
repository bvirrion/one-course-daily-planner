/**
 * Workspace: the set of open files (one tab each), the active tab, settings.
 */
import { computed, reactive, watch } from "vue";
import type { StoreFactory } from "@/storage/store";
import type { Settings, SettingsBackend } from "@/storage/settings";
import { DEFAULT_SETTINGS, mergeSettings } from "@/storage/settings";
import { todayISO } from "@/core/dates";
import { createTab, createTabFile, loadTab, saveNow, type TabState } from "./state";
import { createSchedules, ensureTodaySchedules, loadSchedules, saveSchedulesNow } from "./schedules";
import { platform } from "./platform";

export interface Workspace {
  tabs: TabState[];
  activeId: string | null;
  settings: Settings;
  ready: boolean;
}

export const workspace: Workspace = reactive({
  tabs: [],
  activeId: null,
  settings: { ...DEFAULT_SETTINGS },
  ready: false,
}) as Workspace;

export const activeTab = computed<TabState | null>(() => workspace.tabs.find((t) => t.id === workspace.activeId) ?? null);

let factory: StoreFactory | null = null;
let settingsBackend: SettingsBackend | null = null;

export async function initWorkspace(f: StoreFactory, sb: SettingsBackend): Promise<void> {
  factory = f;
  settingsBackend = sb;
  workspace.settings = mergeSettings(await sb.load());
  const paths = workspace.settings.openFiles.length ? workspace.settings.openFiles : [await f.defaultPath()];
  for (const p of paths) await openFile(p, false);
  const active = workspace.tabs.find((t) => t.path === workspace.settings.activeFile) ?? workspace.tabs[0];
  if (active) workspace.activeId = active.id;
  // A single default tab whose file does not exist yet: create it silently.
  const only = workspace.tabs[0];
  if (workspace.tabs.length === 1 && only && only.missing && workspace.settings.openFiles.length === 0) {
    await createTabFile(only);
    await afterLoad(only);
  }
  workspace.ready = true;
  // The Grok key lives in the OS keychain: refresh what Settings shows about it.
  platform.grok
    ?.keyHint()
    .then((h) => (workspace.settings.grokKeyHint = h))
    .catch(() => {});
  persistOpenFiles();
  watch(
    () => [workspace.settings, workspace.activeId],
    () => persistOpenFiles(),
    { deep: true },
  );
}

function persistOpenFiles(): void {
  if (!settingsBackend || !workspace.ready) return;
  const s = workspace.settings;
  // Assign only when changed: the deep watcher below would otherwise re-trigger itself.
  const open = workspace.tabs.map((t) => t.path);
  if (open.join("\n") !== s.openFiles.join("\n")) s.openFiles = open;
  const active = activeTab.value?.path ?? null;
  if (active !== s.activeFile) s.activeFile = active;
  void settingsBackend.save(JSON.parse(JSON.stringify(s)));
}

export async function openFile(path: string, activate = true): Promise<TabState> {
  if (!factory) throw new Error("workspace not initialised");
  const existing = workspace.tabs.find((t) => t.path === path);
  if (existing) {
    if (activate) workspace.activeId = existing.id;
    return existing;
  }
  const tab = createTab(factory.open(path));
  tab.schedules = createSchedules(factory, path);
  workspace.tabs.push(tab);
  if (activate) workspace.activeId = tab.id;
  await loadTab(tab);
  await afterLoad(tab);
  addRecent(path);
  return tab;
}

/** Once the planning file is there: load its schedules and fill in today's events. */
async function afterLoad(tab: TabState): Promise<void> {
  if (tab.missing || !tab.loaded || tab.error) return;
  if (tab.schedules && !tab.schedules.loaded) await loadSchedules(tab);
  applyTodaySchedules(tab);
}

/** Clock tick: load schedules of files created since, and fill in the events of a new day. */
export async function tickSchedules(today = todayISO()): Promise<void> {
  for (const t of workspace.tabs) {
    if (t.schedules && !t.schedules.loaded && !t.missing && t.loaded) await loadSchedules(t);
    applyTodaySchedules(t, today);
  }
}

/** Write today's recurring events into the tab's file (once per day; a no-op afterwards). */
export function applyTodaySchedules(tab: TabState, today = todayISO()): void {
  ensureTodaySchedules(tab, today, workspace.settings.schedulesApplied);
}

/** Create a new planning file at `path` (skeleton content) and open it. */
export async function newFile(path: string): Promise<TabState> {
  const tab = await openFile(path);
  if (tab.missing) {
    await createTabFile(tab);
    await afterLoad(tab);
  }
  return tab;
}

export async function closeTab(id: string): Promise<void> {
  const i = workspace.tabs.findIndex((t) => t.id === id);
  if (i === -1) return;
  const tab = workspace.tabs[i]!;
  await saveNow(tab);
  if (tab.schedules) {
    await saveSchedulesNow(tab);
    tab.schedules.unwatch?.();
  }
  tab.unwatch?.();
  workspace.tabs.splice(i, 1);
  if (workspace.activeId === id) {
    const next = workspace.tabs[Math.min(i, workspace.tabs.length - 1)];
    workspace.activeId = next?.id ?? null;
  }
}

export function activateTab(id: string): void {
  if (workspace.tabs.some((t) => t.id === id)) workspace.activeId = id;
}

export function activateByOffset(delta: number): void {
  const n = workspace.tabs.length;
  if (n === 0) return;
  const i = workspace.tabs.findIndex((t) => t.id === workspace.activeId);
  const j = ((i === -1 ? 0 : i) + delta + n) % n;
  workspace.activeId = workspace.tabs[j]!.id;
}

export function activateByIndex(index: number): void {
  const t = workspace.tabs[index];
  if (t) workspace.activeId = t.id;
}

export function reorderTabs(from: number, to: number): void {
  const [t] = workspace.tabs.splice(from, 1);
  if (t) workspace.tabs.splice(to, 0, t);
}

function addRecent(path: string): void {
  const r = workspace.settings.recentFiles.filter((p) => p !== path);
  r.unshift(path);
  workspace.settings.recentFiles = r.slice(0, 10);
}

export async function saveAll(): Promise<void> {
  await Promise.all(workspace.tabs.flatMap((t) => [saveNow(t), saveSchedulesNow(t)]));
}

/** Suggested path for a new file next to the active (or default) one. */
export async function suggestNewPath(): Promise<string> {
  const base = activeTab.value?.path ?? (factory ? await factory.defaultPath() : "planning.txt");
  const sep = base.includes("\\") ? "\\" : "/";
  const dir = base.slice(0, base.lastIndexOf(sep) + 1);
  const used = new Set(workspace.tabs.map((t) => t.path));
  for (let i = 2; i < 100; i++) {
    const p = `${dir}planning-${i}.txt`;
    if (!used.has(p)) return p;
  }
  return `${dir}planning-new.txt`;
}
