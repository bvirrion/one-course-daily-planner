<script setup lang="ts">
/**
 * The single top row (the native title bar is off): logo, file tabs,
 * Text | View | Schedules, actions, and the window buttons. Empty areas drag
 * the window; a double-click there maximizes it.
 */
import { computed, ref } from "vue";
import type { Mode } from "@/storage/settings";
import logoUrl from "../assets/logo-mark.svg";
import { activateTab, closeTab, newFile, openFile, reorderTabs, suggestNewPath, workspace, activeTab } from "../workspace";
import { actions, redo, undo } from "../state";
import { platform } from "../platform";
import { ui } from "../ui";
import { editorBridge } from "../editorBridge";
import WindowControls from "./WindowControls.vue";

const emit = defineEmits<{ newTask: [] }>();

const fileMenu = ref(false);
const dragFrom = ref<number | null>(null);

async function onOpen(): Promise<void> {
  fileMenu.value = false;
  const p = await platform.pickOpenPath();
  if (p) await openFile(p);
}
async function onNew(): Promise<void> {
  fileMenu.value = false;
  const p = await platform.pickSavePath(await suggestNewPath(), ["txt"]);
  if (p) await newFile(p);
}
async function onRecent(p: string): Promise<void> {
  fileMenu.value = false;
  await openFile(p);
}
function onNewWeek(): void {
  fileMenu.value = false;
  const t = activeTab.value;
  if (t) actions.newWeek(t);
}
function onDrop(to: number): void {
  if (dragFrom.value !== null && dragFrom.value !== to) reorderTabs(dragFrom.value, to);
  dragFrom.value = null;
}
function setMode(m: Mode): void {
  workspace.settings.mode = m;
}
/** The Schedules editor keeps its own history; the planning file uses the app's. */
const ownHistory = computed(() => workspace.settings.mode === "schedules");
const canUndo = computed(() => (ownHistory.value ? true : !!activeTab.value?.undo.length));
const canRedo = computed(() => (ownHistory.value ? true : !!activeTab.value?.redo.length));
function onUndo(): void {
  if (ownHistory.value) editorBridge.current?.undo?.();
  else if (activeTab.value) undo(activeTab.value);
}
function onRedo(): void {
  if (ownHistory.value) editorBridge.current?.redo?.();
  else if (activeTab.value) redo(activeTab.value);
}
</script>

<template>
  <header class="bar" data-tauri-drag-region>
    <div class="brand" title="One Course · Daily Planner" data-tauri-drag-region>
      <img :src="logoUrl" alt="Daily Planner" />
    </div>

    <nav class="tabs">
      <button
        v-for="(t, i) in workspace.tabs"
        :key="t.id"
        class="tab"
        :class="{ on: t.id === workspace.activeId, missing: t.missing }"
        :title="t.path"
        draggable="true"
        @click="activateTab(t.id)"
        @auxclick.middle.prevent="closeTab(t.id)"
        @dragstart="dragFrom = i"
        @dragover.prevent
        @drop="onDrop(i)"
      >
        <span class="name">{{ t.title }}</span>
        <span v-if="t.dirty" class="dot dirty" title="Unsaved changes"></span>
        <span class="x" title="Close (Ctrl+W)" @click.stop="closeTab(t.id)">×</span>
      </button>
      <div class="filemenu">
        <button class="tab plus" title="Open or create a file" @click.stop="fileMenu = !fileMenu">+</button>
        <div v-if="fileMenu" class="menu" @click.stop>
          <button @click="onNew">New planning file… <kbd>Ctrl+T</kbd></button>
          <button @click="onOpen">Open file… <kbd>Ctrl+O</kbd></button>
          <button :disabled="!activeTab" @click="onNewWeek">New week <kbd>Ctrl+Shift+N</kbd></button>
          <template v-if="workspace.settings.recentFiles.length">
            <div class="sep"></div>
            <div class="head">Recent</div>
            <button v-for="p in workspace.settings.recentFiles" :key="p" :title="p" @click="onRecent(p)">
              {{ p.split(/[\\/]/).pop() }}
            </button>
          </template>
        </div>
      </div>
    </nav>

    <span class="sp" data-tauri-drag-region></span>

    <div class="modesw" role="tablist">
      <button role="tab" title="The planning file as text (Ctrl+E)" :class="{ on: workspace.settings.mode === 'text' }" @click="setMode('text')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12M2 6.5h9M2 9.5h12M2 12.5h7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none" /></svg>
        Text
      </button>
      <button role="tab" title="The day as a list and a timeline (Ctrl+E)" :class="{ on: workspace.settings.mode === 'view' }" @click="setMode('view')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2.5" stroke="currentColor" stroke-width="1.5" fill="none" /><path d="M4.8 7.5l2 2 4-4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
        View
      </button>
      <button role="tab" title="Recurring events (Ctrl+Shift+S)" :class="{ on: workspace.settings.mode === 'schedules' }" @click="setMode('schedules')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5M8 5.5V8l1.8 1.3" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
        Schedules
      </button>
    </div>

    <span class="sp" data-tauri-drag-region></span>

    <button class="ib" title="Undo (Ctrl+Z)" :disabled="!activeTab || !canUndo" @click="onUndo">↶</button>
    <button class="ib" title="Redo (Ctrl+Y)" :disabled="!activeTab || !canRedo" @click="onRedo">↷</button>
    <button class="ib" title="Export CSV / XLSX (Ctrl+Shift+E)" :disabled="!activeTab" @click="ui.exportOpen = true">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7M5 6.8l3 3 3-3M3 12.5h10" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </button>
    <button class="ib" title="Settings (Ctrl+,)" @click="ui.settingsOpen = true">
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.5" fill="none" /><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4 5 11M11 5l1.4-1.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
    </button>
    <button class="ib" title="Keyboard shortcuts (?)" @click="ui.helpOpen = true">?</button>
    <button
      class="cta"
      title="New task (Ctrl+N)"
      :disabled="!activeTab || workspace.settings.mode === 'schedules'"
      @click="emit('newTask')"
    >
      + Task
    </button>
    <WindowControls />
  </header>
</template>

<style scoped>
.bar {
  position: relative;
  z-index: 5;
  height: 40px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 0 0 10px;
  background: var(--bar-bg);
  backdrop-filter: blur(16px);
  border-bottom: 1px solid var(--line);
  user-select: none;
}
.brand {
  display: flex;
  align-items: center;
  margin-right: 6px;
  flex: none;
}
.brand img {
  width: 22px;
  height: 22px;
  pointer-events: none;
}
.tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
  flex: 0 1 auto;
}
.tab {
  height: 30px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 0 12px;
  border-radius: 8px;
  color: var(--ink-2);
  font-weight: 700;
  font-size: 12.5px;
  white-space: nowrap;
  min-width: 0;
  max-width: 220px;
}
.tab:hover:not(.on) {
  background: rgba(31, 36, 48, 0.05);
}
.tab .name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.tab.on {
  background: #fff;
  color: var(--ink);
  box-shadow: 0 2px 8px -4px rgba(31, 36, 48, 0.35);
}
.tab.missing .name {
  text-decoration: line-through;
}
.tab .x {
  color: var(--ink-3);
  font-size: 14px;
  width: 18px;
  height: 18px;
  line-height: 17px;
  text-align: center;
  border-radius: 4px;
  visibility: hidden;
}
.tab.on .x,
.tab:hover .x {
  visibility: visible;
}
.tab .x:hover {
  color: var(--oc-red);
  background: rgba(31, 36, 48, 0.06);
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
}
.dot.dirty {
  background: var(--oc-yellow);
}
.tab.plus {
  padding: 0 10px;
  color: var(--ink-3);
  font-size: 17px;
}
.filemenu {
  position: relative;
}
.filemenu .menu {
  position: fixed;
  top: 38px;
  min-width: 240px;
}
.filemenu .menu kbd {
  margin-left: auto;
}
.modesw {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  background: var(--surface-3);
  border-radius: 999px;
  flex: none;
}
.modesw button {
  height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 0 10px;
  border-radius: 999px;
  color: var(--ink-2);
  font-weight: 800;
  font-size: 12.5px;
}
.modesw button svg {
  width: 14px;
  height: 14px;
}
/* Active mode: dark blue, never black. */
.modesw button.on {
  background: var(--oc-dark-blue);
  color: #fff;
  box-shadow: 0 4px 12px -6px rgba(14, 110, 142, 0.8);
}
.sp {
  flex: 1;
  align-self: stretch;
  min-width: 12px;
}
.ib svg {
  width: 15px;
  height: 15px;
}
.ib {
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 8px;
  display: grid;
  place-items: center;
  color: var(--ink-2);
  font-weight: 800;
  font-size: 14px;
}
.ib:hover:not(:disabled) {
  background: var(--surface-3);
  color: var(--oc-dark-blue);
}
.ib:disabled,
.cta:disabled {
  opacity: 0.4;
  cursor: default;
}
.cta {
  height: 28px;
  margin-left: 4px;
  padding: 0 12px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  font-weight: 800;
  font-size: 12.5px;
  color: #fff;
  background: var(--oc-dark-blue);
  white-space: nowrap;
  flex: none;
}
.cta:hover:not(:disabled) {
  background: var(--oc-blue-hover);
}
@media (max-width: 900px) {
  .modesw button {
    padding: 0 9px;
    font-size: 0;
    gap: 0;
  }
}
</style>
