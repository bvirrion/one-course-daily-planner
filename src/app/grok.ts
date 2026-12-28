/**
 * "Suggest my day" by Grok: one request per click, the reply (Grok's order)
 * cached per (plan, day) — a file, or all open files — and laid out again against the current file on every
 * render, from the time it was asked, so edits made afterwards are followed
 * (and the plan is flagged as outdated) while the times stay fixed.
 */
import { reactive, ref } from "vue";
import { buildPlanRequest, daySignature, parsePlanReply, PLAN_SCHEMA, type PlanRef, type PlanReply } from "@/core/llmPlan";
import type { TabState } from "./state";
import { platform } from "./platform";
import { workspace } from "./workspace";
import { ui } from "./ui";
import { workingRangesOf } from "./suggest";
import { resetManual } from "./manualPlan";
import { planDay, planKey } from "./planDay";

interface GrokEntry {
  status: "loading" | "ok" | "error";
  refs: PlanRef[];
  reply: string;
  /** The day's task lines when asked. */
  signature: string;
  error: string | null;
  askedAt: number;
  /** "now" sent with the request (minutes since midnight on today, else null): the plan is laid out from it, so it stays fixed. */
  now: number | null;
  model: string;
  /** The summary was read and closed (✕); it comes back with the next answer. */
  dismissed?: boolean;
  stats?: GrokStats;
}

/** Where the time went for one answer. */
export interface GrokStats {
  /** Wall-clock time of the call, in ms. */
  ms: number;
  model: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  /** reasoning_effort sent ("" = none sent). */
  effort: string;
}

/** The Rust side gives up after 120 s; the page gives up a little later in any case. */
const PAGE_TIMEOUT_MS = 125_000;

/** Seconds since the pending request started, ticking while one is pending. */
export const waitSeconds = ref(0);
let ticker: ReturnType<typeof setInterval> | null = null;
function tick(): void {
  let oldest = 0;
  for (const e of cache.values()) if (e.status === "loading") oldest = oldest ? Math.min(oldest, e.askedAt) : e.askedAt;
  if (!oldest) {
    if (ticker) clearInterval(ticker);
    ticker = null;
    return;
  }
  waitSeconds.value = Math.round((Date.now() - oldest) / 1000);
}

const cache = reactive(new Map<string, GrokEntry>());
const keyOf = (tab: TabState, date: string) => `${planKey(tab)}|${date}`;

/** Grok is used when on in Settings, with a saved key and a chosen model (desktop only). */
export function grokActive(): boolean {
  const s = workspace.settings;
  return !!platform.grok && s.grokEnabled && !!s.grokKeyHint && !!s.grokModel;
}

export type GrokView =
  | { status: "none" }
  | { status: "loading"; model: string }
  | { status: "error"; error: string; model: string }
  | { status: "ok"; plan: PlanReply; stale: boolean; dismissed: boolean; stats: GrokStats | null };

/** Grok's plan for a day, decoded against the current tasks. */
export function grokView(tab: TabState, date: string): GrokView {
  const e = cache.get(keyOf(tab, date));
  if (!e) return { status: "none" };
  if (e.status === "loading") return { status: "loading", model: e.model };
  if (e.status === "error") return { status: "error", error: e.error ?? "Grok failed.", model: e.model };
  const day = planDay(tab, date);
  if (!day) return { status: "error", error: "This day is no longer in the file.", model: e.model };
  try {
    // Laid out again on every render from Grok's order and the time it was asked: the plan follows
    // the file, but its times do not drift with the clock.
    const plan = parsePlanReply(e.reply, e.refs, day.items, workingRangesOf(date).ranges, e.now);
    return { status: "ok", plan, stale: daySignature(day.items) !== e.signature, dismissed: !!e.dismissed, stats: e.stats ?? null };
  } catch (err) {
    return { status: "error", error: err instanceof Error ? err.message : String(err), model: e.model };
  }
}

/** Ask Grok for the day's timetable (one API call). */
export async function askGrok(tab: TabState, date: string, today: string): Promise<void> {
  const api = platform.grok;
  const day = planDay(tab, date);
  if (!api || !day) return;
  const key = keyOf(tab, date);
  const now = date === today ? ui.nowMin : null;
  // With all files, Grok is told which file each task comes from.
  const fileOf = day.scope === "all" ? (t: { id: string }) => day.owners.get(t.id)?.tab.title ?? null : undefined;
  const req = buildPlanRequest(day.items, date, now, workingRangesOf(date).ranges, workspace.settings.grokPreferences, fileOf);
  const model = workspace.settings.grokModel;
  const entry: GrokEntry = { status: "loading", refs: req.refs, reply: "", signature: daySignature(day.items), error: null, askedAt: Date.now(), now, model };
  cache.set(key, entry);
  waitSeconds.value = 0;
  if (!ticker) ticker = setInterval(tick, 1000);
  // Cleared or asked again meanwhile: drop this answer.
  const current = () => cache.get(key)?.askedAt === entry.askedAt;
  try {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No answer from Grok (${model}) after ${PAGE_TIMEOUT_MS / 1000} s. Try a faster model, or Retry.`)),
        PAGE_TIMEOUT_MS,
      );
    });
    const t0 = performance.now();
    const answer = await Promise.race([api.chat(model, req.system, req.user, PLAN_SCHEMA, workspace.settings.grokReasoningEffort), timeout]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    const stats: GrokStats = {
      ms: Math.round(performance.now() - t0),
      model: answer.model || model,
      promptTokens: answer.prompt_tokens,
      completionTokens: answer.completion_tokens,
      reasoningTokens: answer.reasoning_tokens,
      effort: workspace.settings.grokReasoningEffort,
    };
    const reply = answer.content;
    // Validate once now so a bad reply shows as an error right away.
    parsePlanReply(reply, req.refs, day.items, workingRangesOf(date).ranges, now);
    if (current()) {
      cache.set(key, { ...entry, status: "ok", reply, stats });
      // A new plan from Grok replaces the layout adjusted by hand (a failed call keeps it).
      resetManual(tab, date);
    }
  } catch (err) {
    if (current()) cache.set(key, { ...entry, status: "error", error: err instanceof Error ? err.message : String(err) });
  }
}

/** Close Grok's summary for that day (the plan stays). */
export function dismissGrokNote(tab: TabState, date: string): void {
  const k = keyOf(tab, date);
  const e = cache.get(k);
  if (e) cache.set(k, { ...e, dismissed: true });
}

/** Forget Grok's plans (Clear). */
export function clearGrok(): void {
  cache.clear();
}
