/**
 * The full editor extension bundle for the planner text mode. No history():
 * undo/redo is app-level (App.vue handles Ctrl+Z / Ctrl+Y and the change
 * comes back as an `external` transaction).
 */
import type { Extension } from "@codemirror/state";
import { EditorView, drawSelection, highlightSpecialChars } from "@codemirror/view";
import { search } from "@codemirror/search";
import { plannerGutters } from "./gutters";
import { cursorTaskId, external, plannerField, plannerHandlers, plannerKeymap, rowAt, type PlannerHandlers } from "./planner";
import { plannerTheme } from "./theme";

export { external, headerLineOf, plannerField, setPlannerCtx, setPlannerDoc, type PlannerCtx, type PlannerHandlers } from "./planner";

function setMod(view: EditorView, on: boolean): void {
  view.dom.classList.toggle("cm-p-mod", on);
}

const events = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
    const key = (e.target as HTMLElement | null)?.closest<HTMLElement>(".cm-p-link")?.dataset.key;
    if (!key) return false;
    e.preventDefault();
    view.state.facet(plannerHandlers)?.openKey(key);
    return true;
  },
  contextmenu(e, view) {
    const h = view.state.facet(plannerHandlers);
    if (!h) return false;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    let taskId: string | null = null;
    if (pos !== null) {
      taskId = rowAt(view.state, pos)?.task?.id ?? null;
      const inSelection = view.state.selection.ranges.some((r) => !r.empty && pos >= r.from && pos <= r.to);
      if (!inSelection) view.dispatch({ selection: { anchor: pos } });
    }
    h.contextMenu(e, taskId);
    return true;
  },
  beforeinput(e) {
    // Native contenteditable undo would bypass the app's undo stack.
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault();
      return true;
    }
    return false;
  },
  keydown(e, view) {
    if (e.key === "Control" || e.key === "Meta") setMod(view, true);
    return false;
  },
  keyup(e, view) {
    if (e.key === "Control" || e.key === "Meta") setMod(view, false);
    return false;
  },
  blur(_e, view) {
    setMod(view, false);
    return false;
  },
});

const listener = EditorView.updateListener.of((u) => {
  const h = u.state.facet(plannerHandlers);
  if (!h) return;
  if (u.docChanged && !u.transactions.some((tr) => tr.annotation(external))) h.onText(u.state.doc.toString());
  if (u.docChanged || u.selectionSet) h.onCursorTask(cursorTaskId(u.state));
});

export function plannerExtensions(handlers: PlannerHandlers): Extension {
  return [
    plannerHandlers.of(handlers),
    plannerField,
    plannerGutters(),
    highlightSpecialChars(),
    drawSelection(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    search({ top: true }),
    plannerKeymap(),
    events,
    listener,
    plannerTheme,
  ];
}
