/**
 * Day layouts adjusted by hand on the timeline, per (planning file — or all
 * open files —, day), kept
 * in the app settings so they survive a restart. Display only: the planning
 * file is never touched.
 */
import { addDays, todayISO } from "@/core/dates";
import { rebasePlan, snapshotPlan, type ManualPlan } from "@/core/manualPlan";
import type { Suggestion } from "@/core/suggest";
import type { TabState } from "./state";
import { workspace } from "./workspace";
import { planDay, planKey } from "./planDay";

/** Hand-made layouts older than this many days are forgotten. */
const KEEP_DAYS = 14;

const keyOf = (tab: TabState, date: string) => `${planKey(tab)}|${date}`;

export function manualPlanFor(tab: TabState, date: string): ManualPlan | null {
  return workspace.settings.manualPlans[keyOf(tab, date)] ?? null;
}

/** Store a new set of plans (a new object, so the settings watcher saves it), dropping old days. */
function store(next: Record<string, ManualPlan>): void {
  const oldest = addDays(todayISO(), -KEEP_DAYS);
  const kept: Record<string, ManualPlan> = {};
  for (const [k, p] of Object.entries(next)) if (k.slice(k.lastIndexOf("|") + 1) >= oldest) kept[k] = p;
  workspace.settings.manualPlans = kept;
}

/**
 * Change the day's layout by hand. The first edit freezes `current` (the layout
 * shown); `fn` gets the plan with its blocks pointing at the current tasks.
 */
export function editManual(tab: TabState, date: string, current: Suggestion, fn: (plan: ManualPlan) => ManualPlan): void {
  const day = planDay(tab, date);
  if (!day) return;
  const base = manualPlanFor(tab, date) ?? snapshotPlan(current, day.items);
  store({ ...workspace.settings.manualPlans, [keyOf(tab, date)]: fn(rebasePlan(base, day.items)) });
}

/** Forget the hand-made layout of that day (back to Grok's or the local layout). */
export function resetManual(tab: TabState, date: string): void {
  const k = keyOf(tab, date);
  if (!(k in workspace.settings.manualPlans)) return;
  const next = { ...workspace.settings.manualPlans };
  delete next[k];
  workspace.settings.manualPlans = next;
}
