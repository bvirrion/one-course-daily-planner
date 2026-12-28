<script setup lang="ts">
/**
 * Schedules mode: the recurring-events file (planning.schedules.txt) in a
 * text editor like the Text mode, with a week preview on the right. When
 * leaving, events added here that happen today go into today right away.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { redo as cmRedo, selectAll, undo as cmUndo, undoDepth } from "@codemirror/commands";
import { parseSchedules, type ScheduleEntry } from "@/core/schedule";
import type { TabState } from "../state";
import { addNewEventsToToday, keepMySchedules, reloadSchedules, saveSchedulesNow, setScheduleText } from "../schedules";
import { editorBridge, type EditorCommands } from "../editorBridge";
import { ui } from "../ui";
import { scheduleExtensions, scheduleExternal } from "../editor/schedule";
import { diff, norm } from "../editor/sync";
import SchedulePreview from "./SchedulePreview.vue";

const props = defineProps<{ tab: TabState; today: string }>();

const host = ref<HTMLElement | null>(null);
let view: EditorView | null = null;
let baseline: ScheduleEntry[] = [];

const s = computed(() => props.tab.schedules);
const parsed = computed(() => parseSchedules(s.value?.text ?? ""));

function syncFromTab(): void {
  if (!view || !s.value) return;
  const want = norm(s.value.text);
  const have = view.state.doc.toString();
  if (want !== have) view.dispatch({ changes: diff(have, want), annotations: scheduleExternal.of(true) });
}

function selectedText(v: EditorView): string {
  return v.state.selection.ranges
    .filter((r) => !r.empty)
    .map((r) => v.state.sliceDoc(r.from, r.to))
    .join("\n");
}

const bridge: EditorCommands = {
  hasSelection: () => !!view && view.state.selection.ranges.some((r) => !r.empty),
  copy() {
    if (view) void navigator.clipboard?.writeText(selectedText(view)).catch(() => {});
  },
  cut() {
    if (!view) return;
    const text = selectedText(view);
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => {});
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
  undo() {
    if (view) cmUndo(view);
    view?.focus();
  },
  redo() {
    if (view) cmRedo(view);
    view?.focus();
  },
  canUndo: () => !!view && undoDepth(view.state) > 0,
};

function onContextMenu(e: MouseEvent): void {
  e.preventDefault();
  ui.contextMenu = { x: e.clientX, y: e.clientY, ids: [], fromChecked: false, source: "text" };
}

onMounted(() => {
  const text = norm(s.value?.text ?? "");
  baseline = parseSchedules(text).entries;
  view = new EditorView({
    state: EditorState.create({ doc: text, extensions: scheduleExtensions((t) => setScheduleText(props.tab, t)) }),
    parent: host.value!,
  });
  view.focus();
  editorBridge.current = bridge;
});

onBeforeUnmount(() => {
  if (editorBridge.current === bridge) editorBridge.current = null;
  view?.destroy();
  view = null;
  void saveSchedulesNow(props.tab);
  addNewEventsToToday(props.tab, baseline, props.today);
});

watch(() => s.value?.text, syncFromTab);
</script>

<template>
  <div class="schedmode">
    <section class="sheet glass strong">
      <header class="sh">
        <h2>Schedules</h2>
        <span class="meta">
          {{ parsed.entries.length }} recurring event{{ parsed.entries.length === 1 ? "" : "s" }}
          <template v-if="parsed.errors.size"> · <b class="bad">{{ parsed.errors.size }} to fix</b></template>
        </span>
        <span class="sp"></span>
        <span class="path" :title="s?.path">{{ s?.path.split(/[\\/]/).pop() }}</span>
        <span v-if="s?.saving" class="st">Saving…</span>
        <span v-else-if="s?.dirty" class="st unsaved">● Unsaved</span>
        <span v-else class="st ok">● Saved</span>
      </header>
      <div v-if="s?.conflict" class="conflict">
        The schedules file changed on disk.
        <button class="btn small" @click="reloadSchedules(tab)">Reload it</button>
        <button class="btn small" @click="keepMySchedules(tab)">Keep mine</button>
      </div>
      <p v-if="s?.error" class="err">{{ s.error }}</p>
      <div ref="host" class="host" @contextmenu="onContextMenu"></div>
    </section>
    <SchedulePreview v-if="ui.wide" :entries="parsed.entries" :today="today" />
  </div>
</template>

<style scoped>
.schedmode {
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
.sh {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 6px 18px 6px 14px;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
.sh h2 {
  font: 800 17px var(--wordmark);
  letter-spacing: -0.02em;
  color: var(--ink);
}
.meta {
  font-size: 12.5px;
  color: var(--ink-3);
}
.bad {
  color: var(--red-d);
}
.sp {
  flex: 1;
}
.path {
  font: 11.5px var(--mono);
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.st {
  font-size: 12px;
  font-weight: 800;
}
.st.ok {
  color: var(--mint-d);
}
.st.unsaved {
  color: var(--yellow-d);
}
.conflict {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 14px;
  font-size: 12.5px;
  background: rgba(255, 209, 102, 0.25);
}
.err {
  margin: 0;
  padding: 6px 14px;
  font-size: 12.5px;
  color: var(--red-d);
}
.host {
  flex: 1;
  min-height: 0;
}
.host :deep(.cm-editor) {
  height: 100%;
}
</style>
