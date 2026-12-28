/**
 * Checked tasks (square checkboxes), the right-click menu, and dragging
 * several tasks at once. Shared by the text editor and the day view.
 */
import type { Target } from "@/core/model";
import { findTask } from "@/core/ops";
import { actions, type TabState } from "./state";
import { ui } from "./ui";

export function isChecked(tab: TabState, id: string): boolean {
  return tab.checked.includes(id);
}

/** Tick or untick tasks (`on` omitted = toggle each). */
export function setChecked(tab: TabState, ids: string[], on?: boolean): void {
  const set = new Set(tab.checked);
  for (const id of ids) {
    const want = on ?? !set.has(id);
    if (want) set.add(id);
    else set.delete(id);
  }
  tab.checked = [...set].filter((id) => findTask(tab.doc, id));
}

export function uncheckAll(tab: TabState): void {
  tab.checked = [];
}

/** Tasks a command applies to: the checked set when non-empty, else `fallback`. */
export function targetsOf(tab: TabState, fallback: string | null): { ids: string[]; fromChecked: boolean } {
  if (tab.checked.length) return { ids: [...tab.checked], fromChecked: true };
  return { ids: fallback ? [fallback] : [], fromChecked: false };
}

/** Open the right-click menu at the pointer. */
export function openContextMenu(tab: TabState, e: MouseEvent, taskId: string | null, source: "text" | "view"): void {
  e.preventDefault();
  const { ids, fromChecked } = targetsOf(tab, taskId);
  ui.contextMenu = { x: e.clientX, y: e.clientY, ids, fromChecked, source };
}

// ---------- dragging several tasks ----------
//
// Drop targets are elements carrying `data-drop="backlog"` or `data-drop="YYYY-MM-DD"`
// (day header lines in the editor, drop chips in the view).

function dropUnder(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  return el?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
}

let hot: HTMLElement | null = null;
function highlight(x: number, y: number): string | null {
  const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-drop]") ?? null;
  if (el !== hot) {
    hot?.classList.remove("drop-hot");
    el?.classList.add("drop-hot");
    hot = el;
  }
  return el?.dataset.drop ?? null;
}

/**
 * Start dragging `ids` from a pointerdown. The drag only begins after the pointer
 * moved a few pixels, so a plain click still toggles checkboxes.
 */
export function beginDrag(tab: TabState, ids: string[], label: string, down: PointerEvent): void {
  if (down.button !== 0 || !ids.length) return;
  const x0 = down.clientX;
  const y0 = down.clientY;
  let started = false;
  const move = (e: PointerEvent) => {
    if (!started) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
      started = true;
      document.body.classList.add("is-dragging");
      ui.drag = { ids, label, x: e.clientX, y: e.clientY, over: null };
    }
    e.preventDefault();
    const over = highlight(e.clientX, e.clientY);
    if (ui.drag) Object.assign(ui.drag, { x: e.clientX, y: e.clientY, over });
  };
  const up = (e: PointerEvent) => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    if (!started) return;
    const drop = dropUnder(e.clientX, e.clientY);
    hot?.classList.remove("drop-hot");
    hot = null;
    document.body.classList.remove("is-dragging");
    ui.drag = null;
    if (!drop) return;
    const target: Target = drop === "backlog" ? { type: "backlog" } : { type: "day", date: drop };
    actions.moveTasks(tab, ids, target);
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
}
