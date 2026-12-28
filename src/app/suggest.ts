/**
 * "Suggest my day" for the UI: the layout of a day on the working hours, for
 * the active file or all open files (see planDay.ts), recomputed live from the
 * files while the suggestion is switched on
 * (Ctrl+J / the Suggest button). Display only. A layout adjusted by hand on
 * the timeline wins over Grok's and the local one until it is reset.
 */
import { weekdayOf } from "@/core/dates";
import { isTask } from "@/core/model";
import { rangesOf, parseRanges, type Range } from "@/core/hours";
import { suggestDay, type Suggestion } from "@/core/suggest";
import { applyManualPlan } from "@/core/manualPlan";
import type { TabState } from "./state";
import { workspace } from "./workspace";
import { ui } from "./ui";
import { askGrok, clearGrok, grokActive, grokView, type GrokStats } from "./grok";
import { manualPlanFor } from "./manualPlan";
import { planDay, type PlanDay } from "./planDay";

/** Hours used on a day off, so a suggestion can still be shown. */
const DAY_OFF_FALLBACK = parseRanges("9:00-18:00").ranges;

/** Working ranges of a date, and whether it is a day off. */
export function workingRangesOf(date: string): { ranges: Range[]; off: boolean } {
  const ranges = rangesOf(workspace.settings.workingHours, weekdayOf(date));
  return ranges.length ? { ranges, off: false } : { ranges: DAY_OFF_FALLBACK, off: true };
}

export type SuggestState =
  | { kind: "off" }
  /** The date is not in the file (in no open file, for all files; e.g. this week was never added). */
  | { kind: "noDay" }
  /** The day has no task to lay out. */
  | { kind: "empty" }
  | {
      kind: "ok";
      suggestion: Suggestion;
      /** The tasks laid out (one file, or all open files merged). */
      plan: PlanDay;
      /** Who laid it out. With Grok on, the local layout is shown until Grok answers (or when it failed); "manual" = adjusted by hand. */
      source: "local" | "grok" | "manual";
      grok: GrokInfo | null;
    };

/** Grok's side of the suggestion, for the strip under the Suggest button. */
export interface GrokInfo {
  status: "none" | "loading" | "error" | "ok";
  /** Model asked (or to be asked). */
  model: string;
  summary: string;
  error: string | null;
  /** The file changed since Grok answered. */
  stale: boolean;
  /** The summary was closed by the user. */
  dismissed: boolean;
  /** Time and tokens of the answer. */
  stats: GrokStats | null;
  /** Reasons Grok gave for the tasks it left out, by task id. */
  reasons: Map<string, string>;
}

/** Grok's state for the strip, or null when Grok is not set up. */
function grokInfo(tab: TabState, date: string): { info: GrokInfo; suggestion: Suggestion | null } | null {
  if (!grokActive()) return null;
  const g = grokView(tab, date);
  if (g.status === "ok")
    return {
      info: { status: "ok", model: workspace.settings.grokModel, summary: g.plan.summary, error: null, stale: g.stale, dismissed: g.dismissed, stats: g.stats, reasons: g.plan.reasons },
      suggestion: g.plan.suggestion,
    };
  return {
    info: {
      status: g.status,
      model: g.status === "loading" || g.status === "error" ? g.model : workspace.settings.grokModel,
      summary: "",
      error: g.status === "error" ? g.error : null,
      stale: false,
      dismissed: false,
      stats: null,
      reasons: new Map(),
    },
    suggestion: null,
  };
}

/** What "Suggest my day" shows for `date`: the layout, or why there is none. */
export function suggestState(tab: TabState, date: string, today: string): SuggestState {
  if (!ui.suggestOn) return { kind: "off" };
  const plan = planDay(tab, date);
  if (!plan) return { kind: "noDay" };
  if (!plan.items.some((l) => isTask(l) && l.status !== "cancelled")) return { kind: "empty" };
  const ranges = workingRangesOf(date).ranges;
  const g = grokInfo(tab, date);
  const manual = manualPlanFor(tab, date);
  // Adjusted by hand: shown until reset or until Grok answers again (Grok's reasons still label the Remaining tray).
  if (manual) return { kind: "ok", suggestion: applyManualPlan(manual, plan.items, ranges), plan, source: "manual", grok: g?.info ?? null };
  if (g?.suggestion) return { kind: "ok", suggestion: g.suggestion, plan, source: "grok", grok: g.info };
  // Laid out from the time Suggest was switched on, not the live clock: the timetable stays put.
  const local = suggestDay(plan.items, ranges, { now: date === today ? (ui.suggestAt ?? ui.nowMin) : null });
  return { kind: "ok", suggestion: local, plan, source: "local", grok: g?.info ?? null };
}

/** The suggestion for `date`, or null when switched off or there is nothing to lay out. */
export function suggestionFor(tab: TabState, date: string, today: string): Suggestion | null {
  const st = suggestState(tab, date, today);
  return st.kind === "ok" ? st.suggestion : null;
}

/**
 * The Suggest button / Ctrl+J: switch on (asking Grok when it is set up) or
 * clear. A layout adjusted by hand is only hidden by Clear, and shown again
 * (without asking Grok) when switched back on.
 */
export function toggleSuggest(tab: TabState, date: string, today: string): void {
  if (ui.suggestOn) {
    ui.suggestOn = false;
    clearGrok();
    return;
  }
  ui.suggestOn = true;
  ui.suggestAt = ui.nowMin;
  if (grokActive() && !manualPlanFor(tab, date)) void askGrok(tab, date, today);
}

/**
 * The This file / All files switch. While a suggestion is shown, the other
 * scope is laid out at once, asking Grok when it is set up and has nothing yet
 * for that scope (like switching Suggest on).
 */
export function setSuggestScope(tab: TabState, date: string, today: string, scope: "tab" | "all"): void {
  if (workspace.settings.suggestScope === scope) return;
  workspace.settings.suggestScope = scope;
  if (!ui.suggestOn) return;
  ui.suggestAt = ui.nowMin;
  if (grokActive() && !manualPlanFor(tab, date) && grokView(tab, date).status === "none") void askGrok(tab, date, today);
}
