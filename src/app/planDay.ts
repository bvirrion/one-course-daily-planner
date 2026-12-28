/**
 * The tasks "Suggest my day" works on: the active file's day, or — with the
 * "All files" scope and several files open — the same day of every open file,
 * merged in tab-bar order. Everything Suggest-related (local layout, Grok,
 * hand-made layouts, the timeline, the agenda) reads its tasks from here.
 *
 * Merged tasks are copies whose id is prefixed with a hash of their file's
 * path (ids are only unique within one file), so the merged day is the same
 * whichever tab is active. `owners` maps each id back to its file and real task.
 */
import type { Line, Task } from "@/core/model";
import { isTask } from "@/core/model";
import { findDay } from "@/core/ops";
import { fnv1a } from "@/core/ids";
import type { TabState } from "./state";
import { workspace } from "./workspace";

export type PlanScope = "tab" | "all";

export interface Owner {
  tab: TabState;
  /** The task as it is in its file. */
  task: Task;
}

export interface PlanDay {
  scope: PlanScope;
  /** Key of the plan for caches and hand-made layouts: the file path, or "*all*". */
  key: string;
  items: Line[];
  /** Item id → its file and real task. */
  owners: Map<string, Owner>;
  /** Number of files that have this day. */
  files: number;
}

const ALL_KEY = "*all*";

const usable = (t: TabState) => t.loaded && !t.missing;

/** The open files a merged day is made of, in tab-bar order. */
export function planTabs(): TabState[] {
  return workspace.tabs.filter(usable);
}

/** Scope in effect: "all" only when the setting says so and several files are open. */
export function planScope(): PlanScope {
  return workspace.settings.suggestScope === "all" && planTabs().length > 1 ? "all" : "tab";
}

/** Key of the plan of `tab` in the current scope (Grok answers, hand-made layouts). */
export function planKey(tab: TabState, scope: PlanScope = planScope()): string {
  return scope === "all" ? ALL_KEY : tab.path;
}

/** The day `date` in the current scope, or null when no file has it. */
export function planDay(tab: TabState, date: string, scope: PlanScope = planScope()): PlanDay | null {
  if (scope === "tab") {
    const day = findDay(tab.doc, date);
    if (!day) return null;
    const owners = new Map<string, Owner>();
    for (const l of day.items) if (isTask(l)) owners.set(l.id, { tab, task: l });
    return { scope, key: planKey(tab, scope), items: day.items, owners, files: 1 };
  }
  const items: Line[] = [];
  const owners = new Map<string, Owner>();
  let files = 0;
  for (const t of planTabs()) {
    const day = findDay(t.doc, date);
    if (!day) continue;
    const prefix = `${fnv1a(t.path)}~`;
    if (files) items.push({ kind: "blank", id: `${prefix}sep` });
    files++;
    for (const l of day.items) {
      const id = prefix + l.id;
      if (isTask(l)) {
        items.push({ ...l, id });
        owners.set(id, { tab: t, task: l });
      } else items.push({ ...l, id });
    }
  }
  return files ? { scope, key: ALL_KEY, items, owners, files } : null;
}

/** The file title of a task of the plan when it is not in `tab` (another file), else null. */
export function foreignFile(plan: PlanDay | null, id: string, tab: TabState): string | null {
  const o = plan?.owners.get(id);
  return o && o.tab !== tab ? o.tab.title : null;
}
