<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { todayISO } from "@/core/dates";
import { findDay, findTask } from "@/core/ops";
import { dayTotals, fmtMinutes, projectsOf } from "@/core/stats";
import { seedProjectColors } from "./colors";
import { activateByIndex, activateByOffset, activeTab, closeTab, newFile, openFile, saveAll, suggestNewPath, tickSchedules, workspace } from "./workspace";
import { actions, redo, undo, type TabState } from "./state";
import { platform } from "./platform";
import { closeAll, minutesNow, ui } from "./ui";
import { editorBridge } from "./editorBridge";
import { toggleSuggest } from "./suggest";
import { setChecked, targetsOf, uncheckAll } from "./selection";
import TabBar from "./components/TabBar.vue";
import ConflictBanner from "./components/ConflictBanner.vue";
import TextMode from "./components/TextMode.vue";
import ViewMode from "./components/ViewMode.vue";
import SchedulesMode from "./components/SchedulesMode.vue";
import ContextMenu from "./components/ContextMenu.vue";
import MovePicker from "./components/MovePicker.vue";
import ExportDialog from "./components/ExportDialog.vue";
import SettingsDialog from "./components/SettingsDialog.vue";

const today = ref(todayISO());
const tab = computed(() => activeTab.value);
const mode = computed(() => workspace.settings.mode);
const dialogOpen = computed(() => ui.movePickerFor !== null || ui.exportOpen || ui.settingsOpen || ui.helpOpen);
const todayTotals = computed(() => {
  const d = tab.value ? findDay(tab.value.doc, today.value) : null;
  return d ? dayTotals(d) : null;
});

// ----- stable project colours: assign in first-seen order per document -----
watch(
  () => tab.value?.text,
  () => {
    if (tab.value) seedProjectColors(projectsOf(tab.value.doc));
  },
  { immediate: true },
);

// ----- helpers -----
function visibleTaskIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".viewmode [data-task-id]")].map((e) => e.dataset.taskId!);
}
function select(t: TabState, id: string | null): void {
  t.selectedId = id;
  if (id) void nextTick(() => document.querySelector(`.viewmode [data-task-id="${id}"]`)?.scrollIntoView({ block: "nearest" }));
}
function moveSelection(t: TabState, delta: number): void {
  const ids = visibleTaskIds();
  if (!ids.length) return;
  const i = t.selectedId ? ids.indexOf(t.selectedId) : -1;
  const next = i === -1 ? (delta > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + delta));
  select(t, ids[next]!);
}
function toggleMode(): void {
  workspace.settings.mode = mode.value === "text" ? "view" : "text";
}
function openSchedules(): void {
  workspace.settings.mode = mode.value === "schedules" ? "text" : "schedules";
}
function newTask(): void {
  const t = tab.value;
  if (!t) return;
  if (mode.value === "schedules") return;
  if (mode.value === "text" && editorBridge.current?.insertTask) {
    editorBridge.current.insertTask(today.value);
    return;
  }
  const target = { type: "day" as const, date: t.viewDate };
  const loc = t.selectedId ? findTask(t.doc, t.selectedId) : null;
  const inDay = loc?.target?.type === "day" && loc.target.date === t.viewDate;
  t.editingId = null;
  t.draft = { target, afterId: inDay ? t.selectedId : null };
}
/** Ctrl+D / Ctrl+I / Ctrl+Shift+X: set the status of the checked tasks, else toggle the current one. */
function statusCommand(t: TabState, status: "done" | "inprogress" | "todaydone" | "cancelled"): void {
  if (t.checked.length) actions.setStatusMany(t, t.checked, status);
  else if (t.selectedId) actions.toggleStatus(t, t.selectedId, status);
}

/** Alt+1…5 / Alt+0: set or clear the priority (checked lines, else toggle it on the current one). */
function priorityCommand(t: TabState, priority: number | null): void {
  if (t.checked.length) actions.setPriorityMany(t, t.checked, priority);
  else if (t.selectedId) {
    const cur = findTask(t.doc, t.selectedId)?.task.priority ?? null;
    actions.setPriorityMany(t, [t.selectedId], cur === priority ? null : priority);
  }
}

// ----- keyboard -----
async function onKey(e: KeyboardEvent): Promise<void> {
  const t = tab.value;
  const ctrl = e.ctrlKey || e.metaKey;
  const target = e.target as HTMLElement | null;
  const inEditor = !!target?.closest(".cm-editor");
  const inInput = !inEditor && !!target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  // Global commands (also from inside inputs and the editor).
  if (ctrl && !e.shiftKey && k === "o") {
    e.preventDefault();
    const p = await platform.pickOpenPath();
    if (p) await openFile(p);
    return;
  }
  if (ctrl && k === "t") {
    e.preventDefault();
    const p = await platform.pickSavePath(await suggestNewPath(), ["txt"]);
    if (p) await newFile(p);
    return;
  }
  if (ctrl && k === "w") {
    e.preventDefault();
    if (t) await closeTab(t.id);
    return;
  }
  if (ctrl && k === "Tab") {
    e.preventDefault();
    activateByOffset(e.shiftKey ? -1 : 1);
    return;
  }
  if (ctrl && /^[1-9]$/.test(k)) {
    e.preventDefault();
    activateByIndex(parseInt(k, 10) - 1);
    return;
  }
  if (ctrl && k === ",") {
    e.preventDefault();
    ui.settingsOpen = true;
    return;
  }
  if (ctrl && e.shiftKey && k === "e") {
    e.preventDefault();
    ui.exportOpen = true;
    return;
  }
  if (ctrl && k === "e") {
    e.preventDefault();
    toggleMode();
    return;
  }
  if (ctrl && k === "j") {
    e.preventDefault();
    if (t) toggleSuggest(t, mode.value === "view" ? t.viewDate : today.value, today.value);
    return;
  }
  if (ctrl && e.shiftKey && k === "s") {
    e.preventDefault();
    openSchedules();
    return;
  }
  if (ctrl && e.shiftKey && k === "n") {
    e.preventDefault();
    if (t) actions.newWeek(t);
    return;
  }
  if (ctrl && k === "s") {
    e.preventDefault();
    await saveAll();
    return;
  }
  if (k === "Escape") {
    if (dialogOpen.value || ui.contextMenu) {
      closeAll();
      return;
    }
    if (inInput) return;
    if (t?.checked.length) uncheckAll(t);
    else if (t && !inEditor) t.selectedId = null;
    return;
  }
  if (!t || inInput || dialogOpen.value) return;
  // The Schedules editor handles its own keys (undo included).
  if (mode.value === "schedules") return;

  // Commands that work in both modes (the editor lets these keys through).
  if (ctrl && !e.shiftKey && k === "z") {
    e.preventDefault();
    undo(t);
    return;
  }
  if (ctrl && (k === "y" || (e.shiftKey && k === "z"))) {
    e.preventDefault();
    redo(t);
    return;
  }
  if (ctrl && !e.shiftKey && k === "n") {
    e.preventDefault();
    newTask();
    return;
  }
  if (ctrl && !e.shiftKey && k === "d") {
    e.preventDefault();
    statusCommand(t, "done");
    return;
  }
  if (ctrl && e.shiftKey && k === "d") {
    e.preventDefault();
    statusCommand(t, "todaydone");
    return;
  }
  if (ctrl && !e.shiftKey && k === "i") {
    e.preventDefault();
    statusCommand(t, "inprogress");
    return;
  }
  if (ctrl && e.shiftKey && k === "x") {
    e.preventDefault();
    statusCommand(t, "cancelled");
    return;
  }
  // Alt+digit by key position, so it works on layouts where digits need Shift
  // (not the numpad: Alt+numpad types Windows Alt codes).
  const prio = e.altKey && !ctrl && !e.shiftKey ? /^Digit([0-5])$/.exec(e.code) : null;
  if (prio) {
    e.preventDefault();
    const n = parseInt(prio[1]!, 10);
    priorityCommand(t, n === 0 ? null : n);
    return;
  }
  if (ctrl && k === "m") {
    e.preventDefault();
    const { ids } = targetsOf(t, t.selectedId);
    if (ids.length) ui.movePickerFor = ids;
    return;
  }
  if (ctrl && k === "r") {
    e.preventDefault();
    const date = mode.value === "view" ? t.viewDate : today.value;
    actions.rollover(t, date, workspace.settings.workingDays);
    return;
  }
  if (inEditor) return;

  // View mode: list navigation.
  if (ctrl && k === "a") {
    e.preventDefault();
    setChecked(t, visibleTaskIds(), true);
  } else if (ctrl && k === " ") {
    e.preventDefault();
    if (t.selectedId) setChecked(t, [t.selectedId]);
  } else if (ctrl && (k === "ArrowUp" || k === "ArrowDown")) {
    e.preventDefault();
    if (t.selectedId) actions.reorder(t, t.selectedId, k === "ArrowUp" ? -1 : 1);
  } else if (k === "ArrowUp" || k === "ArrowDown") {
    e.preventDefault();
    moveSelection(t, k === "ArrowUp" ? -1 : 1);
  } else if (k === "Enter") {
    e.preventDefault();
    if (t.selectedId && !e.shiftKey) t.editingId = t.selectedId;
    else newTask();
  } else if (k === "Delete" || k === "Backspace") {
    e.preventDefault();
    const { ids } = targetsOf(t, t.selectedId);
    if (!ids.length) return;
    const order = visibleTaskIds();
    const i = t.selectedId ? order.indexOf(t.selectedId) : -1;
    actions.deleteTasks(t, ids);
    const next = order.slice(i + 1).find((id) => !ids.includes(id)) ?? order.slice(0, Math.max(i, 0)).reverse().find((id) => !ids.includes(id));
    await nextTick();
    select(t, next && findTask(t.doc, next) ? next : null);
  } else if (k === " ") {
    e.preventDefault();
    if (t.selectedId) actions.cycleStatus(t, t.selectedId);
  } else if (k === "?") {
    ui.helpOpen = true;
  }
}

function onResize(): void {
  ui.wide = window.innerWidth >= 900;
}
function onGlobalClick(): void {
  ui.contextMenu = null;
}
function tick(): void {
  ui.nowMin = minutesNow();
  const prev = today.value;
  today.value = todayISO();
  // The day turned over while the app was open: tabs showing "today" follow it,
  // and a suggestion still on is laid out from now rather than from yesterday evening.
  if (prev !== today.value) ui.suggestAt = ui.nowMin;
  if (prev !== today.value)
    for (const t of workspace.tabs) {
      if (t.viewDate === prev) t.viewDate = today.value;
      if (t.focusTarget.type === "day" && t.focusTarget.date === prev) t.focusTarget = { type: "day", date: today.value };
    }
  void tickSchedules(today.value);
}
function onVisible(): void {
  if (document.visibilityState === "visible") tick();
}
let clock: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  window.addEventListener("keydown", onKey);
  window.addEventListener("resize", onResize);
  window.addEventListener("click", onGlobalClick);
  window.addEventListener("beforeunload", () => void saveAll());
  window.addEventListener("focus", tick);
  document.addEventListener("visibilitychange", onVisible);
  clock = setInterval(tick, 30_000);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("resize", onResize);
  window.removeEventListener("click", onGlobalClick);
  window.removeEventListener("focus", tick);
  document.removeEventListener("visibilitychange", onVisible);
  if (clock) clearInterval(clock);
});

const SHORTCUTS: Array<[string, string]> = [
  ["Ctrl+E", "Switch between Text and View"],
  ["Ctrl+Shift+S", "Schedules (recurring events) and back"],
  ["Ctrl+N", "New task (today in Text, the shown day in View)"],
  ["Ctrl+X / C / V", "Cut / copy / paste text (Text mode, like any editor)"],
  ["Alt+↑ / Alt+↓", "Move the line up / down (Text mode)"],
  ["Ctrl+Space", "Check / uncheck the current line or task"],
  ["Right-click", "Text commands and actions on the checked lines"],
  ["Ctrl+D / Ctrl+I", "Done / In Progress (checked lines, else the current one)"],
  ["Ctrl+Shift+D", "In Progress Today Done (today's share done, rolls over as In Progress)"],
  ["Ctrl+Shift+X", "Cancelled"],
  ["Alt+1 … Alt+5 / Alt+0", "Priority P1 (most important) … P5 / none (no priority counts as P5)"],
  ["Ctrl+M", "Move to… (day, backlog, another file)"],
  ["Ctrl+R", "Roll over today (View: the shown day)"],
  ["Esc", "Uncheck all / close"],
  ["↑ / ↓, Enter, Space, Delete", "View: select, edit, cycle status, delete"],
  ["Ctrl+A", "View: check all tasks shown"],
  ["Ctrl+J", "Suggest my day: lay the day out on the working hours (again to clear)"],
  ["Drag on the timeline", "Move a block (drop on another to run in parallel), drag its bottom edge to resize, drop on Remaining to unschedule"],
  ["Ctrl+Shift+N", "New week"],
  ["Ctrl+F", "Find in the text (Text mode)"],
  ["Ctrl+Shift+E", "Export CSV / XLSX"],
  ["Ctrl+Z / Ctrl+Y", "Undo / redo"],
  ["Ctrl+O / Ctrl+T / Ctrl+W", "Open file / new file / close tab"],
  ["Ctrl+Tab / Ctrl+1…9", "Switch tab"],
  ["Ctrl+,", "Settings"],
];
</script>

<template>
  <div class="app">
    <div class="blob b1"></div>
    <div class="blob b2"></div>
    <div class="blob b3"></div>
    <div class="blob b4"></div>

    <TabBar @new-task="newTask" />
    <ConflictBanner v-if="tab" :tab="tab" />

    <main class="stage">
      <template v-if="tab && tab.loaded && !tab.missing">
        <TextMode v-if="mode === 'text'" :key="'t' + tab.id" :tab="tab" :today="today" />
        <ViewMode v-else-if="mode === 'view'" :key="'v' + tab.id" :tab="tab" :today="today" />
        <SchedulesMode v-else-if="tab.schedules?.loaded" :key="'s' + tab.id" :tab="tab" :today="today" />
        <p v-else class="empty">{{ tab.schedules?.error ?? "Loading the schedules…" }}</p>
      </template>
      <p v-else-if="tab && !tab.loaded" class="empty">Loading…</p>
      <p v-else-if="!tab && workspace.ready" class="empty">No file open. Press <kbd>Ctrl+O</kbd> to open one or <kbd>Ctrl+T</kbd> to create one.</p>
    </main>

    <footer class="statusbar">
      <template v-if="tab">
        <span v-if="tab.saving" class="state">Saving…</span>
        <span v-else-if="tab.dirty" class="state unsaved">● Unsaved</span>
        <span v-else class="state ok">● Saved</span>
        <span class="path" :title="tab.path">{{ tab.path }}</span>
        <span v-if="tab.checked.length" class="checked">
          <span class="cb on"></span><b>{{ tab.checked.length }} checked</b> · right-click for actions · Esc to clear
        </span>
      </template>
      <span class="sp"></span>
      <span v-if="todayTotals && todayTotals.count">Today <b>{{ fmtMinutes(todayTotals.done) }}</b> / {{ fmtMinutes(todayTotals.planned) }}</span>
      <span class="help"><kbd>?</kbd> shortcuts</span>
    </footer>

    <div v-if="ui.drag" class="drag-ghost" :style="{ left: ui.drag.x + 14 + 'px', top: ui.drag.y + 10 + 'px' }">
      <span class="label">{{ ui.drag.label }}</span>
      <span v-if="ui.drag.ids.length > 1" class="more">+{{ ui.drag.ids.length - 1 }}</span>
      <span class="badge">{{ ui.drag.ids.length }}</span>
    </div>

    <ContextMenu v-if="tab && ui.contextMenu" :tab="tab" :today="today" />
    <MovePicker v-if="tab && ui.movePickerFor" :tab="tab" :task-ids="ui.movePickerFor" />
    <ExportDialog v-if="ui.exportOpen" />
    <SettingsDialog v-if="ui.settingsOpen" />
    <div v-if="ui.helpOpen" class="overlay" @click="ui.helpOpen = false">
      <div class="dialog" @click.stop>
        <h2>Keyboard shortcuts</h2>
        <table class="keys">
          <tr v-for="[k, d] in SHORTCUTS" :key="k">
            <td><kbd>{{ k }}</kbd></td>
            <td>{{ d }}</td>
          </tr>
        </table>
        <p class="muted small">
          Task syntax: <code>OPS-42: Renew certificates @16:00 - 30min</code>. Prefix = project/key, <code>@16:00</code> = time anchor, trailing
          <code>- 1h30</code> = duration. Status is written as <code>// Done</code>, <code>// In Progress</code>, <code>// Cancelled</code>.
        </p>
        <div class="actions"><button class="btn primary" @click="ui.helpOpen = false">Close</button></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.blob {
  position: absolute;
  border-radius: 50%;
  filter: blur(70px);
  z-index: 0;
  pointer-events: none;
}
.b1 {
  width: 420px;
  height: 360px;
  left: -80px;
  top: 60px;
  background: var(--oc-mint);
  opacity: 0.3;
}
.b2 {
  width: 380px;
  height: 300px;
  left: 42%;
  top: 46%;
  background: var(--oc-yellow);
  opacity: 0.36;
}
.b3 {
  width: 420px;
  height: 360px;
  right: -60px;
  top: -60px;
  background: var(--oc-blue);
  opacity: 0.26;
}
.b4 {
  width: 380px;
  height: 320px;
  right: 120px;
  bottom: -160px;
  background: var(--oc-red);
  opacity: 0.22;
}
.stage {
  position: relative;
  z-index: 1;
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 10px 12px;
}
.stage > :deep(*) {
  flex: 1;
  min-width: 0;
}
.empty {
  margin: auto;
  color: var(--ink-2);
}
.statusbar {
  position: relative;
  z-index: 3;
  height: 24px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 14px;
  background: rgba(255, 255, 255, 0.9);
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
}
.statusbar b {
  color: var(--ink);
}
.state {
  font-weight: 800;
}
.state.ok {
  color: var(--mint-d);
}
.state.unsaved {
  color: var(--yellow-d);
}
.path {
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--mono);
  font-size: 11.5px;
  min-width: 0;
}
.checked {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 20px;
  padding: 0 10px 0 6px;
  border-radius: 999px;
  background: var(--check-bg);
  color: var(--oc-dark-blue);
}
.checked b {
  color: var(--oc-dark-blue);
}
.checked .cb {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
.checked .cb::after {
  width: 6px;
  height: 3px;
}
.sp {
  flex: 1;
}
.drag-ghost {
  position: fixed;
  z-index: 90;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 360px;
  padding: 7px 12px;
  background: #fff;
  border: 1px solid var(--line-2);
  border-radius: 10px;
  box-shadow:
    6px 6px 0 -1px #fff,
    6px 6px 0 0 var(--line-2),
    var(--shadow-pop);
  font-family: var(--mono);
  font-size: 12.5px;
  transform: rotate(-2deg);
}
.drag-ghost .label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drag-ghost .more {
  color: var(--ink-3);
  font-family: var(--sans);
  font-size: 11px;
}
.drag-ghost .badge {
  position: absolute;
  top: -10px;
  right: -10px;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--oc-red);
  color: #fff;
  font: 800 12px var(--sans);
  display: grid;
  place-items: center;
}
.keys td {
  padding: 3px 10px 3px 0;
  vertical-align: top;
  font-size: 12.5px;
}
.small {
  font-size: 12px;
}
code {
  font-family: var(--mono);
  font-size: 12px;
}
</style>
