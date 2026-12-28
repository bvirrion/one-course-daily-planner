<script setup lang="ts">
/**
 * Right-click menu, drawn like the Windows 11 text menu: text commands first,
 * then the planner actions for the checked lines (or the line under the pointer).
 */
import { computed, onMounted, ref } from "vue";
import type { Status, Target } from "@/core/model";
import { addDays, formatDayLabel, mondayOf } from "@/core/dates";
import { addTask, findTask, rolloverTarget } from "@/core/ops";
import { parseTaskLine } from "@/core/parse";
import { taskLine } from "@/core/serialize";
import { actions, mutate, undo, type TabState } from "../state";
import { workspace } from "../workspace";
import { ui } from "../ui";
import { editorBridge } from "../editorBridge";
import { uncheckAll } from "../selection";

const props = defineProps<{ tab: TabState; today: string }>();
const menu = computed(() => ui.contextMenu!);
const ids = computed(() => menu.value.ids.filter((id) => findTask(props.tab.doc, id)));
const count = computed(() => ids.value.length);
const text = computed(() => menu.value.source === "text");
const sel = computed(() => text.value && (editorBridge.current?.hasSelection() ?? false));
const label = computed(() => {
  if (!menu.value.fromChecked) return text.value ? "This line" : "This task";
  const noun = text.value ? "line" : "task";
  return `${count.value} checked ${noun}${count.value === 1 ? "" : "s"}`;
});

const root = ref<HTMLElement | null>(null);
const pos = ref({ left: menu.value.x, top: menu.value.y });
/** The open sub-menu. */
const sub = ref<"move" | "prio" | null>(null);
const subLeft = ref(false);
onMounted(() => {
  const el = root.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const left = Math.min(menu.value.x, window.innerWidth - r.width - 8);
  const top = Math.min(menu.value.y, window.innerHeight - r.height - 8);
  pos.value = { left: Math.max(8, left), top: Math.max(8, top) };
  subLeft.value = pos.value.left + r.width + 230 > window.innerWidth;
});

function close(): void {
  ui.contextMenu = null;
}
function run(fn: () => void): void {
  fn();
  close();
}

// ----- text commands -----
const ownUndo = computed(() => (text.value ? editorBridge.current?.undo : undefined));
const canUndo = computed(() => (ownUndo.value ? (editorBridge.current?.canUndo?.() ?? true) : props.tab.undo.length > 0));
function onUndo(): void {
  run(() => (ownUndo.value ? editorBridge.current?.undo?.() : undo(props.tab)));
}
function onCut(): void {
  run(() => editorBridge.current?.cut());
}
async function onCopy(): Promise<void> {
  if (text.value) return run(() => editorBridge.current?.copy());
  const lines = ids.value.map((id) => taskLine(findTask(props.tab.doc, id)!.task));
  close();
  await navigator.clipboard.writeText(lines.join("\n") + "\n");
}
async function onPaste(): Promise<void> {
  if (text.value) return run(() => editorBridge.current?.paste());
  close();
  // In the view, pasted task lines are added to the day shown.
  const clip = await navigator.clipboard.readText();
  const target: Target = { type: "day", date: props.tab.viewDate };
  for (const raw of clip.split(/\r?\n/)) {
    const t = parseTaskLine(raw.startsWith("-") ? raw : `- ${raw}`, "clip");
    if (t && t.body.trim()) mutate(props.tab, (d) => addTask(d, target, t.body, { status: t.status }));
  }
}
function onDelete(): void {
  run(() => editorBridge.current?.deleteSelection());
}
function onSelectAll(): void {
  run(() => editorBridge.current?.selectAll());
}

// ----- planner actions -----
function status(s: Status): void {
  run(() => actions.setStatusMany(props.tab, ids.value, s));
}
/** Priority shared by all the targets (null = none written), or undefined when they differ. */
const curPrio = computed(() => {
  const ps = new Set(ids.value.map((id) => findTask(props.tab.doc, id)!.task.priority));
  return ps.size === 1 ? [...ps][0]! : undefined;
});
function priority(p: number | null): void {
  run(() => actions.setPriorityMany(props.tab, ids.value, p));
}
function moveTo(t: Target): void {
  run(() => actions.moveTasks(props.tab, ids.value, t));
}
const tomorrow = computed(() => addDays(props.today, 1));
const nextMonday = computed(() => addDays(mondayOf(props.today), 7));
const nextWorking = computed(() => rolloverTarget(props.today, workspace.settings.workingDays));
function rollToTomorrow(): void {
  run(() => actions.rollTasks(props.tab, ids.value, nextWorking.value));
}
function pickDay(): void {
  const list = ids.value;
  close();
  ui.movePickerFor = list;
}
function del(): void {
  run(() => actions.deleteTasks(props.tab, ids.value));
}
function clearChecks(): void {
  run(() => uncheckAll(props.tab));
}
</script>

<template>
  <div ref="root" class="osmenu" :style="{ left: pos.left + 'px', top: pos.top + 'px' }" @click.stop @contextmenu.prevent>
    <template v-if="text">
      <button :disabled="!canUndo" @click="onUndo"><span class="ic">↶</span>Undo<kbd>Ctrl+Z</kbd></button>
      <div class="sep"></div>
      <button :disabled="!sel" @click="onCut"><span class="ic">✂</span>Cut<kbd>Ctrl+X</kbd></button>
      <button :disabled="!sel" @click="onCopy"><span class="ic">⧉</span>Copy<kbd>Ctrl+C</kbd></button>
      <button @click="onPaste"><span class="ic">📋︎</span>Paste<kbd>Ctrl+V</kbd></button>
      <button :disabled="!sel" @click="onDelete"><span class="ic">🗑︎</span>Delete<kbd>Del</kbd></button>
      <div class="sep"></div>
      <button @click="onSelectAll"><span class="ic">⬚</span>Select all<kbd>Ctrl+A</kbd></button>
    </template>
    <template v-else>
      <button :disabled="!count" @click="onCopy"><span class="ic">⧉</span>Copy<kbd>Ctrl+C</kbd></button>
      <button @click="onPaste"><span class="ic">📋︎</span>Paste<kbd>Ctrl+V</kbd></button>
    </template>

    <template v-if="count">
      <div class="sep"></div>
      <div class="label"><span v-if="menu.fromChecked" class="cb on mini"></span>{{ label }}</div>
      <button @click="status('done')"><span class="ic"><i class="dot done"></i></span>Mark done<kbd>Ctrl+D</kbd></button>
      <button @click="status('todaydone')"><span class="ic"><i class="dot tdone"></i></span>Mark in progress · today done<kbd>Ctrl+Shift+D</kbd></button>
      <button @click="status('inprogress')"><span class="ic"><i class="dot prog"></i></span>Mark in progress<kbd>Ctrl+I</kbd></button>
      <div class="has-sub" @mouseenter="sub = 'prio'" @mouseleave="sub = null">
        <button :class="{ hover: sub === 'prio' }" @click="sub = sub === 'prio' ? null : 'prio'">
          <span class="ic"><i v-if="curPrio" class="ppill mini" :class="`p${curPrio}`">P{{ curPrio }}</i><template v-else>⚑</template></span>Priority<span class="arrow">›</span>
        </button>
        <div v-if="sub === 'prio'" class="osmenu sub" :class="{ left: subLeft }">
          <button v-for="p in [1, 2, 3, 4, 5]" :key="p" @click="priority(p)">
            <span class="ic"><i class="ppill mini" :class="`p${p}`">P{{ p }}</i></span>{{ p === 1 ? "Most important" : p === 5 ? "Least important" : "Priority " + p
            }}<span v-if="curPrio === p" class="tick">✓</span><kbd>Alt+{{ p }}</kbd>
          </button>
          <div class="sep"></div>
          <button @click="priority(null)">
            <span class="ic">∅</span>None (counts as P5)<span v-if="curPrio === null" class="tick">✓</span><kbd>Alt+0</kbd>
          </button>
        </div>
      </div>
      <div class="has-sub" @mouseenter="sub = 'move'" @mouseleave="sub = null">
        <button :class="{ hover: sub === 'move' }" @click="sub = sub === 'move' ? null : 'move'"><span class="ic">⇥</span>Move to<span class="arrow">›</span></button>
        <div v-if="sub === 'move'" class="osmenu sub" :class="{ left: subLeft }">
          <button @click="moveTo({ type: 'day', date: today })"><span class="ic">▦</span>Today<kbd class="plain">{{ formatDayLabel(today) }}</kbd></button>
          <button @click="moveTo({ type: 'day', date: tomorrow })"><span class="ic">▦</span>Tomorrow<kbd class="plain">{{ formatDayLabel(tomorrow) }}</kbd></button>
          <button @click="moveTo({ type: 'day', date: nextMonday })"><span class="ic">▦</span>Next Monday<kbd class="plain">{{ formatDayLabel(nextMonday) }}</kbd></button>
          <button @click="moveTo({ type: 'backlog' })"><span class="ic">▤</span>Backlog</button>
          <div class="sep"></div>
          <button @click="pickDay"><span class="ic">▦</span>Pick a day…<kbd>Ctrl+M</kbd></button>
        </div>
      </div>
      <button @click="rollToTomorrow"><span class="ic">↪</span>Roll to {{ formatDayLabel(nextWorking) }}</button>
      <button @click="moveTo({ type: 'backlog' })"><span class="ic">▤</span>Send to backlog</button>
      <button class="danger" @click="del"><span class="ic">🗑︎</span>Delete {{ text ? "lines" : "tasks" }}</button>
      <template v-if="menu.fromChecked">
        <div class="sep"></div>
        <button @click="clearChecks"><span class="ic">☒</span>Uncheck all<kbd>Esc</kbd></button>
      </template>
    </template>
  </div>
</template>

<style scoped>
.osmenu {
  position: fixed;
  z-index: 80;
  min-width: 250px;
  padding: 4px;
  background: rgba(252, 252, 253, 0.97);
  border: 1px solid rgba(0, 0, 0, 0.1);
  border-radius: 8px;
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.16),
    0 1px 3px rgba(0, 0, 0, 0.08);
  font-family: var(--os-font);
  font-size: 13.5px;
  color: #1b1b1b;
  user-select: none;
}
.osmenu button {
  display: flex;
  align-items: center;
  width: 100%;
  height: 32px;
  padding: 0 10px 0 8px;
  border-radius: 4px;
  text-align: left;
  font-family: inherit;
  font-size: inherit;
  color: inherit;
  gap: 0;
}
.osmenu button:hover:not(:disabled),
.osmenu button.hover {
  background: rgba(0, 0, 0, 0.055);
}
.osmenu button:disabled {
  color: #a0a0a0;
  cursor: default;
}
.osmenu button.danger {
  color: #c42b1c;
}
.ic {
  width: 30px;
  flex: none;
  display: inline-grid;
  place-items: center;
  font-size: 14px;
  color: #444;
}
.osmenu button:disabled .ic {
  opacity: 0.45;
}
.danger .ic {
  color: #c42b1c;
}
.osmenu kbd {
  margin-left: auto;
  padding-left: 24px;
  font: 12px var(--os-font);
  color: #6b6b6b;
  background: none;
  border: 0;
}
.osmenu kbd.plain {
  color: #8a8a8a;
}
.arrow {
  margin-left: auto;
  font-size: 16px;
  color: #6b6b6b;
}
.sep {
  height: 1px;
  background: rgba(0, 0, 0, 0.08);
  margin: 4px 0;
}
.label {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px 4px 16px;
  font-size: 12px;
  color: #6b6b6b;
}
.cb.mini {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
.cb.mini::after {
  width: 6px;
  height: 3px;
}
.dot {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  display: inline-block;
}
.dot.done {
  background: var(--oc-mint);
}
.dot.tdone {
  border: 2px solid var(--td-mid);
  background: var(--td-bg);
}
.dot.prog {
  border: 2px solid #e0a92a;
  background: linear-gradient(90deg, var(--oc-yellow) 50%, #fff 50%);
}
.has-sub {
  position: relative;
}
.ppill.mini {
  height: 16px;
  padding: 0 5px;
  font-size: 10px;
  font-style: normal;
  vertical-align: 0;
}
.tick {
  margin-left: 8px;
  color: var(--oc-dark-blue);
  font-weight: 700;
}
.sub {
  position: absolute;
  top: -4px;
  left: calc(100% + 2px);
  min-width: 220px;
}
.sub.left {
  left: auto;
  right: calc(100% + 2px);
}
</style>
