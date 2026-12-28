/** UI-only global state (open dialogs, menus, drags). Not persisted. */
import { reactive } from "vue";

export interface ContextMenu {
  x: number;
  y: number;
  /** Tasks the actions apply to: the checked ones, else the task under the pointer. */
  ids: string[];
  /** True when the ids are the checked set (menu shows "N checked lines"). */
  fromChecked: boolean;
  /** Menu opened from the text editor (full text section) or the view (Copy / Paste only). */
  source: "text" | "view";
}

export interface DragState {
  ids: string[];
  x: number;
  y: number;
  /** Label of the first dragged task (ghost). */
  label: string;
  /** Drop target under the pointer: "backlog" or an ISO date. */
  over: string | null;
}

export const ui = reactive({
  movePickerFor: null as string[] | null,
  contextMenu: null as ContextMenu | null,
  exportOpen: false,
  settingsOpen: false,
  helpOpen: false,
  /** "Suggest my day" layout shown on the timeline / agenda (display only). */
  suggestOn: false,
  /** Minutes since midnight when Suggest was switched on: the local layout is laid out from then (a fixed timetable). */
  suggestAt: null as number | null,
  /** Minutes since midnight, refreshed by the App clock. */
  nowMin: minutesNow(),
  drag: null as DragState | null,
  /** Wide layout: side column shown next to the editor / list. */
  wide: typeof window !== "undefined" ? window.innerWidth >= 900 : true,
});

export function minutesNow(d = new Date()): number {
  return d.getHours() * 60 + d.getMinutes();
}

export function closeAll(): void {
  ui.movePickerFor = null;
  ui.contextMenu = null;
  ui.exportOpen = false;
  ui.settingsOpen = false;
  ui.helpOpen = false;
}
