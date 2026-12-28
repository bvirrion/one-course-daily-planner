import { DEFAULT_WORKING_HOURS, workingDaysOf } from "@/core/hours";
import type { ManualPlan } from "@/core/manualPlan";

/** Persisted app settings (tauri-plugin-store on desktop, localStorage in a browser). */

export interface Settings {
  /** Paths of the open tabs, in order. */
  openFiles: string[];
  /** Path of the active tab. */
  activeFile: string | null;
  recentFiles: string[];
  /** e.g. "https://myorg.atlassian.net" → links to {base}/browse/KEY. Empty = no links. */
  jiraBaseUrl: string;
  /** Project → CSS colour override. */
  projectColors: Record<string, string>;
  /** Weekday indexes (0 = Monday) that count as working days for rollover. Derived from `workingHours`. */
  workingDays: number[];
  /** Working hours per weekday (0 = Monday), e.g. "9:00-12:30, 13:30-18:00"; "" = day off. */
  workingHours: string[];
  /** Planning file path → last date its schedules were written into (once per day). */
  schedulesApplied: Record<string, string>;
  /** "Suggest my day" asks Grok (xAI) instead of the local layout. */
  grokEnabled: boolean;
  /** xAI model id, picked in Settings after "Test". */
  grokModel: string;
  /** xAI `reasoning_effort` sent with every request ("" = not sent, the model's default). */
  grokReasoningEffort: string;
  /** Free-text planning preferences sent with every Grok request. */
  grokPreferences: string;
  /** Last 4 characters of the saved key (the key itself is in the OS keychain), or null. */
  grokKeyHint: string | null;
  /** Last used mode: the text editor, the day view, or the recurring events. */
  mode: Mode;
  /** Day layouts adjusted by hand on the timeline, by "planning file path|YYYY-MM-DD" ("*all*|…" for all files; display only). */
  manualPlans: Record<string, ManualPlan>;
  /** "Suggest my day" lays out the active file's day, or the day of every open file. */
  suggestScope: "tab" | "all";
}

export type Mode = "text" | "view" | "schedules";

export const DEFAULT_SETTINGS: Settings = {
  openFiles: [],
  activeFile: null,
  recentFiles: [],
  jiraBaseUrl: "",
  projectColors: {},
  workingDays: [0, 1, 2, 3, 4],
  workingHours: [...DEFAULT_WORKING_HOURS],
  schedulesApplied: {},
  grokEnabled: false,
  grokModel: "",
  grokReasoningEffort: "",
  grokPreferences: "",
  grokKeyHint: null,
  mode: "text",
  manualPlans: {},
  suggestScope: "tab",
};

export interface SettingsBackend {
  load(): Promise<Partial<Settings>>;
  save(s: Settings): Promise<void>;
}

const LS_KEY = "daily-planner.settings";

export const localStorageSettings: SettingsBackend = {
  async load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    } catch {
      return {};
    }
  },
  async save(s) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(s));
    } catch {
      /* ignore */
    }
  },
};

export async function tauriSettingsBackend(): Promise<SettingsBackend> {
  const { load } = await import("@tauri-apps/plugin-store");
  const store = await load("settings.json", { autoSave: true, defaults: {} });
  return {
    async load() {
      const s = await store.get<Settings>("settings");
      return s ?? {};
    },
    async save(s) {
      await store.set("settings", s);
      await store.save();
    },
  };
}

export function mergeSettings(partial: Partial<Settings>): Settings {
  const s: Settings = {
    ...DEFAULT_SETTINGS,
    ...partial,
    projectColors: { ...partial.projectColors },
    schedulesApplied: { ...partial.schedulesApplied },
    manualPlans: { ...partial.manualPlans },
  };
  // Settings from before working hours: default hours on the old working days.
  const hours = Array.isArray(partial.workingHours) && partial.workingHours.length === 7 ? partial.workingHours : null;
  s.workingHours = hours
    ? [...hours]
    : DEFAULT_WORKING_HOURS.map((_, i) => ((partial.workingDays ?? DEFAULT_SETTINGS.workingDays).includes(i) ? DEFAULT_WORKING_HOURS[0]! : ""));
  s.workingDays = workingDaysOf(s.workingHours);
  if (!["text", "view", "schedules"].includes(s.mode)) s.mode = "text";
  if (s.suggestScope !== "all") s.suggestScope = "tab";
  return s;
}
