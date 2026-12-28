<script lang="ts">
/** Cursor and scroll of each tab's editor, kept across remounts (mode / tab switches). */
const memory = new Map<string, { anchor: number; head: number; scrollTop: number }>();
</script>

<script setup lang="ts">
/**
 * Text mode: the planning file in a CodeMirror 6 editor on a frosted sheet,
 * with the planner decorations (src/app/editor/) and the side column.
 *
 * Two-way sync: user edits → setText(tab, text); changes made elsewhere
 * (actions, undo/redo, reloads) arrive through `tab.text` and are applied as a
 * minimal diff marked `external`, so cursor and scroll are kept and nothing
 * echoes back.
 */
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from "vue";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { selectAll } from "@codemirror/commands";
import { mondayOf } from "@/core/dates";
import { findTask } from "@/core/ops";
import { lineMap } from "@/core/serialize";
import { actions, setText, type TabState } from "../state";
import { beginDrag, openContextMenu, setChecked } from "../selection";
import { editorBridge, type EditorCommands } from "../editorBridge";
import { platform } from "../platform";
import { workspace } from "../workspace";
import { ui } from "../ui";
import {
  external,
  headerLineOf,
  plannerExtensions,
  plannerField,
  setPlannerCtx,
  setPlannerDoc,
  type PlannerCtx,
  type PlannerHandlers,
} from "../editor/setup";
import { diff, norm } from "../editor/sync";
import DayPanel from "./DayPanel.vue";

const props = defineProps<{ tab: TabState; today: string }>();

const host = ref<HTMLElement | null>(null);
let view: EditorView | null = null;

/** Bring the editor in line with `tab.text` (after an action, undo/redo or reload). */
function syncFromTab(): void {
  if (!view) return;
  const want = norm(props.tab.text);
  const have = view.state.doc.toString();
  if (want === have) return;
  view.dispatch({
    changes: diff(have, want),
    annotations: external.of(true),
    effects: setPlannerDoc.of(toRaw(props.tab.doc)),
  });
}

/**
 * `tab.doc` was replaced for the same text (typing re-parsed it, a reload):
 * hand it over so the editor uses the ids the rest of the app knows.
 */
function syncDoc(): void {
  if (!view) return;
  if (view.state.doc.toString() !== norm(props.tab.text)) return; // syncFromTab handles it
  const doc = toRaw(props.tab.doc);
  if (view.state.field(plannerField).a.doc === doc) return;
  view.dispatch({ effects: setPlannerDoc.of(doc) });
}

const ctx = computed<PlannerCtx>(() => ({
  checked: new Set(props.tab.checked),
  today: props.today,
  workingDays: [...workspace.settings.workingDays],
  dropOver: ui.drag?.over ?? null,
  linkable: !!workspace.settings.jiraBaseUrl.trim(),
}));

const handlers: PlannerHandlers = {
  onText: (text) => setText(props.tab, text),
  onCursorTask: (id) => {
    if (props.tab.selectedId !== id) props.tab.selectedId = id;
  },
  toggleCheck: (ids, on) => setChecked(props.tab, ids, on),
  dragChecked: (e) => {
    const ids = [...props.tab.checked];
    const first = ids.map((id) => findTask(props.tab.doc, id)?.task).find((t) => t);
    const label = first ? first.body + (ids.length > 1 ? `  +${ids.length - 1}` : "") : "";
    beginDrag(props.tab, ids, label, e);
  },
  rollover: (date, to) => actions.rollover(props.tab, date, workspace.settings.workingDays, to),
  openKey: (key) => {
    const base = workspace.settings.jiraBaseUrl.trim().replace(/\/+$/, "");
    if (base) void platform.openExternal(`${base}/browse/${encodeURIComponent(key)}`);
  },
  contextMenu: (e, id) => openContextMenu(props.tab, e, id, "text"),
};

// ----- editor commands for the right-click menu and Ctrl+N -----

function selectedText(v: EditorView): string {
  return v.state.selection.ranges
    .filter((r) => !r.empty)
    .map((r) => v.state.sliceDoc(r.from, r.to))
    .join("\n");
}

function writeClipboard(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => {});
}

const bridge: EditorCommands = {
  hasSelection: () => !!view && view.state.selection.ranges.some((r) => !r.empty),
  copy() {
    if (view) writeClipboard(selectedText(view));
  },
  cut() {
    if (!view) return;
    const text = selectedText(view);
    if (!text) return;
    writeClipboard(text);
    view.dispatch({ ...view.state.replaceSelection(""), userEvent: "delete.cut", scrollIntoView: true });
    view.focus();
  },
  paste() {
    void navigator.clipboard
      ?.readText()
      .then((text) => {
        if (!view || !text) return;
        view.dispatch({ ...view.state.replaceSelection(norm(text)), userEvent: "input.paste", scrollIntoView: true });
        view.focus();
      })
      .catch(() => {});
  },
  deleteSelection() {
    if (!view || !bridge.hasSelection()) return;
    view.dispatch({ ...view.state.replaceSelection(""), userEvent: "delete.selection", scrollIntoView: true });
    view.focus();
  },
  selectAll() {
    if (!view) return;
    selectAll(view);
    view.focus();
  },
  focus() {
    view?.focus();
  },
  insertTask(date) {
    if (!view) return;
    const task = actions.addTask(props.tab, { type: "day", date }, "");
    syncFromTab();
    const idx = lineMap(props.tab.doc).findIndex((l) => l.id === task.id);
    if (idx === -1) return;
    const line = view.state.doc.line(Math.min(idx + 1, view.state.doc.lines));
    view.dispatch({ selection: { anchor: line.to }, effects: EditorView.scrollIntoView(line.to, { y: "center" }) });
    view.focus();
  },
};

// ----- scrolling -----

/** Put today's day header (else the current week's header) near the top. */
function scrollToToday(v: EditorView): void {
  let n = headerLineOf(v.state, props.today);
  if (n === null) {
    const monday = mondayOf(props.today);
    const i = v.state.field(plannerField).a.rows.findIndex((r) => r.info.kind === "week" && r.info.date === monday);
    n = i === -1 ? null : i + 1;
  }
  if (n === null) return;
  const line = v.state.doc.line(n);
  v.dispatch({ selection: { anchor: line.to }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 8 }) });
}

// ----- lifecycle -----

onMounted(() => {
  const doc = norm(props.tab.text);
  const mem = memory.get(props.tab.id);
  const clamp = (n: number) => Math.max(0, Math.min(doc.length, n));
  const state = EditorState.create({
    doc,
    selection: mem ? EditorSelection.single(clamp(mem.anchor), clamp(mem.head)) : undefined,
    extensions: plannerExtensions(handlers),
  });
  view = new EditorView({ state, parent: host.value! });
  view.dispatch({ effects: [setPlannerCtx.of(ctx.value), setPlannerDoc.of(toRaw(props.tab.doc))] });
  if (mem) {
    const top = mem.scrollTop;
    requestAnimationFrame(() => {
      if (view) view.scrollDOM.scrollTop = top;
    });
  } else {
    scrollToToday(view);
  }
  view.focus();
  editorBridge.current = bridge;
});

onBeforeUnmount(() => {
  if (editorBridge.current === bridge) editorBridge.current = null;
  if (!view) return;
  const sel = view.state.selection.main;
  memory.set(props.tab.id, { anchor: sel.anchor, head: sel.head, scrollTop: view.scrollDOM.scrollTop });
  view.destroy();
  view = null;
});

watch(() => props.tab.text, syncFromTab);
watch(() => props.tab.doc, syncDoc);
watch(ctx, (c) => view?.dispatch({ effects: setPlannerCtx.of(c) }));
</script>

<template>
  <div class="textmode">
    <section class="sheet glass strong">
      <div ref="host" class="host"></div>
    </section>
    <DayPanel v-if="ui.wide" :tab="tab" :date="today" :today="today" />
  </div>
</template>

<style scoped>
.textmode {
  display: flex;
  gap: 16px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: 100%;
}
.sheet {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 6px 0 0 4px;
}
.host {
  flex: 1;
  min-height: 0;
}
.host :deep(.cm-editor) {
  height: 100%;
}
</style>
