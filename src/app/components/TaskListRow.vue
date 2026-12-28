<script setup lang="ts">
/**
 * One task row of the view-mode list: square selection checkbox, round status
 * circle, key / project, title, anchor chip, priority (P1–P4), duration, file line number.
 * Click selects, double-click edits the line in place, right-click opens the
 * context menu, pointer-drag moves the checked rows (or this row alone).
 */
import { computed, nextTick, ref, watch } from "vue";
import type { Target, Task } from "@/core/model";
import { formatDuration } from "@/core/duration";
import { formatTime } from "@/core/hours";
import { lineText } from "@/core/ops";
import { actions, type TabState } from "../state";
import { workspace } from "../workspace";
import { platform } from "../platform";
import { beginDrag, openContextMenu } from "../selection";

const props = defineProps<{
  tab: TabState;
  task: Task;
  target: Target;
  line: number | null;
  suggestedAt?: number | null;
  /** Title of the task's file when it is shown from another tab (All files agenda): no checkbox, drag or menu. */
  foreign?: string;
}>();
const emit = defineEmits<{ (e: "check", ev: MouseEvent): void }>();

const checked = computed(() => props.tab.checked.includes(props.task.id));
const selected = computed(() => props.tab.selectedId === props.task.id);
const editing = computed(() => props.tab.editingId === props.task.id);
const draft = ref("");
const input = ref<HTMLInputElement | null>(null);

async function focusEditor(): Promise<void> {
  draft.value = lineText(props.task);
  await nextTick();
  input.value?.focus();
  input.value?.select();
}
watch(editing, (on) => {
  if (on) void focusEditor();
});
// Editing may already be requested (Enter from the App shell) when the row mounts.
if (editing.value) void focusEditor();

const jiraUrl = computed(() => {
  const base = workspace.settings.jiraBaseUrl.replace(/\/+$/, "");
  return base && props.task.key ? `${base}/browse/${props.task.key}` : null;
});
const displayTitle = computed(() => props.task.title || props.task.body || "(empty)");

function select(): void {
  props.tab.selectedId = props.task.id;
  props.tab.focusTarget = props.target;
}
function startEdit(): void {
  select();
  props.tab.editingId = props.task.id;
}
function commit(): void {
  if (!editing.value) return;
  const text = draft.value.trim();
  props.tab.editingId = null;
  if (text === "") {
    actions.deleteTask(props.tab, props.task.id);
    return;
  }
  if (text !== lineText(props.task)) actions.setLine(props.tab, props.task.id, text);
}
function cancel(): void {
  props.tab.editingId = null;
}
function onKey(e: KeyboardEvent): void {
  e.stopPropagation();
  if (e.key === "Enter") {
    e.preventDefault();
    commit();
  } else if (e.key === "Escape") {
    e.preventDefault();
    cancel();
  }
}
function toggleDone(): void {
  select();
  actions.toggleStatus(props.tab, props.task.id, "done");
}
function onCheck(e: MouseEvent): void {
  select();
  emit("check", e);
}
function onMenu(e: MouseEvent): void {
  e.stopPropagation();
  if (props.foreign) return e.preventDefault();
  if (!checked.value) select();
  openContextMenu(props.tab, e, props.task.id, "view");
}
function onKeyClick(e: MouseEvent): void {
  if (!(e.ctrlKey || e.metaKey) || !jiraUrl.value) return;
  e.preventDefault();
  e.stopPropagation();
  void platform.openExternal(jiraUrl.value);
}
function onPointerDown(e: PointerEvent): void {
  if (editing.value || e.button !== 0 || props.foreign) return;
  if ((e.target as HTMLElement).closest("input, button, .cb, .status-dot")) return;
  const ids = checked.value ? [...props.tab.checked] : [props.task.id];
  const label = ids.length > 1 ? `${displayTitle.value} +${ids.length - 1}` : displayTitle.value;
  beginDrag(props.tab, ids, label, e);
}
</script>

<template>
  <div
    class="lrow"
    :class="[task.status, { checked, selected, editing }]"
    :data-task-id="task.id"
    @click="select"
    @dblclick.stop="startEdit"
    @contextmenu="onMenu"
    @pointerdown="onPointerDown"
  >
    <span
      v-if="!foreign"
      class="cb"
      :class="{ on: checked }"
      role="checkbox"
      :aria-checked="checked"
      title="Check (Shift+click: range)"
      @click.stop="onCheck"
      @dblclick.stop
    ></span>
    <span v-else class="cb-gap"></span>
    <button
      class="status-dot"
      :class="task.status"
      :title="task.status === 'done' ? 'Done — click to reopen' : 'Mark done'"
      @click.stop="toggleDone"
      @dblclick.stop
    ></button>
    <input
      v-if="editing"
      ref="input"
      v-model="draft"
      class="input edit"
      spellcheck="false"
      placeholder="OPS-42: Renew certificates @16:00 - 30min  // Done"
      @keydown="onKey"
      @blur="commit"
      @click.stop
      @dblclick.stop
    />
    <template v-else>
      <span class="t">
        <a
          v-if="task.key"
          class="key"
          :href="jiraUrl ?? undefined"
          :title="jiraUrl ? `Ctrl+click to open ${jiraUrl}` : task.key"
          @click.prevent="onKeyClick"
          >{{ task.key }}</a
        ><span v-else-if="task.project" class="prefix">{{ task.project }}</span>
        <span class="title" title="Double-click to edit">{{ displayTitle }}</span>
      </span>
      <span v-if="task.anchor" class="anc" title="Fixed time">@{{ task.anchor }}</span>
      <span v-else-if="suggestedAt != null" class="sgt" title="Suggested start (Suggest my day)">~{{ formatTime(suggestedAt) }}</span>
      <span v-if="task.status === 'inprogress'" class="tag">In progress</span>
      <span v-else-if="task.status === 'todaydone'" class="tag tdone" title="In Progress Today Done: today's share is done; rolls over as In Progress">Today done</span>
      <span v-if="foreign" class="fl" :title="`From ${foreign}: change its status or text here; check, move or drag it from its own tab`">{{
        foreign
      }}</span>
      <span v-if="task.priority !== null && task.priority < 5" class="ppill" :class="`p${task.priority}`" :title="`Priority ${task.priority} (P1 = most important)`"
        >P{{ task.priority }}</span
      >
      <span class="dur">{{ task.duration !== null ? formatDuration(task.duration) : "" }}</span>
    </template>
    <span class="ln" :title="line ? `Line ${line} of the file` : ''">{{ line ? `L${line}` : "" }}</span>
  </div>
</template>

<style scoped>
.sgt {
  flex: none;
  font: 700 11.5px var(--sans);
  color: var(--oc-dark-blue);
  background: rgba(222, 237, 243, 0.8);
  border: 1px dashed rgba(17, 138, 178, 0.5);
  border-radius: 999px;
  padding: 0 7px;
  font-variant-numeric: tabular-nums;
}
.lrow {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 34px;
  padding: 0 12px;
  border-radius: 11px;
  font-size: 13.8px;
  position: relative;
  cursor: default;
  user-select: none;
  border: 1px solid transparent;
}
.lrow:hover {
  background: rgba(255, 255, 255, 0.75);
}
.lrow:hover .cb {
  border-color: rgba(14, 110, 142, 0.6);
}
.lrow.checked {
  background: var(--check-bg);
  border-color: rgba(17, 138, 178, 0.18);
}
.lrow.selected {
  border-color: rgba(17, 138, 178, 0.55);
  box-shadow: 0 0 0 1px rgba(17, 138, 178, 0.25);
}
.cb {
  width: 17px;
  height: 17px;
  border-radius: 5px;
}
.cb-gap {
  width: 17px;
  flex: none;
}
/* The task's file, when it comes from another tab (All files agenda). */
.fl {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font: 700 10.5px var(--sans);
  color: var(--ink-2);
  background: rgba(31, 36, 48, 0.07);
  border: 1px solid rgba(31, 36, 48, 0.1);
  white-space: nowrap;
}
.status-dot {
  width: 19px;
  height: 19px;
}
.t {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.key {
  color: var(--oc-dark-blue);
  font-weight: 800;
  margin-right: 5px;
  cursor: pointer;
}
.key:hover {
  text-decoration: underline;
  text-decoration-color: rgba(14, 110, 142, 0.45);
  text-underline-offset: 3px;
}
.prefix {
  color: var(--ink-3);
  font-weight: 800;
  font-size: 12.5px;
  margin-right: 5px;
}
.anc {
  font: 800 11.5px var(--sans);
  color: #fff;
  background: var(--oc-dark-blue);
  border-radius: 999px;
  padding: 2px 9px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tag {
  font-size: 11px;
  font-weight: 800;
  padding: 3px 9px;
  border-radius: 999px;
  white-space: nowrap;
  color: var(--yellow-d);
  background: rgba(255, 209, 102, 0.35);
}
.tag.tdone {
  color: var(--td-ink);
  background: var(--td-bg);
}
.dur {
  font-weight: 800;
  font-size: 12.5px;
  color: var(--ink-2);
  min-width: 46px;
  text-align: right;
  white-space: nowrap;
}
.ln {
  font: 600 11px var(--mono);
  color: var(--faint);
  width: 30px;
  text-align: right;
  flex: none;
}
.edit {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  font-family: var(--mono);
  font-size: 12.5px;
}
.lrow.done .title,
.lrow.done .dur {
  color: var(--ink-3);
}
.lrow.done .key {
  color: rgba(14, 110, 142, 0.5);
}
.lrow.done .anc,
.lrow.done .ppill {
  opacity: 0.55;
}
.lrow.cancelled .title,
.lrow.cancelled .dur {
  color: var(--ink-3);
  text-decoration: line-through;
  text-decoration-color: var(--oc-red);
}
.lrow.cancelled .key {
  color: var(--ink-3);
}
.lrow.cancelled .anc,
.lrow.cancelled .ppill {
  opacity: 0.45;
}
</style>
