<script setup lang="ts">
/**
 * View mode: the shown day's tasks as a list (grouped like the blank-line
 * groups of the file) plus the backlog, and a right column with the day's
 * time line. Everything edits the document through `actions` / `mutate`.
 */
import { computed } from "vue";
import type { Status, Target, Task } from "@/core/model";
import { WEEKDAY_NAMES } from "@/core/model";
import { addDays, fromISO, weekdayOf } from "@/core/dates";
import { findDay, rollableTasksOf, rolloverTargets, tasksIn } from "@/core/ops";
import { fmtMinutes, groupsOf } from "@/core/stats";
import { lineMap } from "@/core/serialize";
import { actions, type TabState } from "../state";
import { workspace } from "../workspace";
import { ui } from "../ui";
import { setChecked } from "../selection";
import TaskListRow from "./TaskListRow.vue";
import DraftRow from "./DraftRow.vue";
import DropChips from "./DropChips.vue";
import DayPanel from "./DayPanel.vue";
import { suggestState, workingRangesOf } from "../suggest";
import { formatTime } from "@/core/hours";
import AgendaList from "./AgendaList.vue";
import SuggestEmpty from "./SuggestEmpty.vue";

const props = defineProps<{ tab: TabState; today: string }>();

const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const shortLabel = (iso: string) => `${SHORT[weekdayOf(iso)]} ${fromISO(iso).getDate()}`;
const longLabel = (iso: string) => `${WEEKDAY_NAMES[weekdayOf(iso)]} ${fromISO(iso).getDate()}`;

const date = computed(() => props.tab.viewDate);
const isToday = computed(() => date.value === props.today);
const day = computed(() => findDay(props.tab.doc, date.value));
const dayTarget = computed<Target>(() => ({ type: "day", date: date.value }));
const backlogTarget: Target = { type: "backlog" };

const title = computed(() => (isToday.value ? "Today's tasks" : longLabel(date.value)));
const subtitle = computed(() => {
  const d = fromISO(date.value);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return isToday.value ? longLabel(date.value) : `${months[d.getMonth()]} ${d.getFullYear()}`;
});

// ---------- day content ----------

interface GroupView {
  key: string;
  label: string;
  tasks: Task[];
  target: Target;
  backlog: boolean;
}

const dayGroups = computed<GroupView[]>(() =>
  day.value
    ? groupsOf(day.value.items).map((g, i) => ({
        key: `g${i}-${g.tasks[0]?.id ?? ""}`,
        label: g.label ?? "—",
        tasks: g.tasks,
        target: dayTarget.value,
        backlog: false,
      }))
    : [],
);
const backlogGroup = computed<GroupView | null>(() => {
  const items = props.tab.doc.backlog?.items;
  if (!items) return null;
  return { key: "backlog", label: "Backlog", tasks: tasksIn(items), target: backlogTarget, backlog: true };
});
const groups = computed<GroupView[]>(() => (backlogGroup.value ? [...dayGroups.value, backlogGroup.value] : dayGroups.value));

const dayTasks = computed(() => dayGroups.value.flatMap((g) => g.tasks));
/** Visible order, for Shift+click ranges. */
const visibleIds = computed(() => groups.value.flatMap((g) => g.tasks.map((t) => t.id)));

const counts = computed(() => {
  const c: Record<Status, number> = { todo: 0, inprogress: 0, todaydone: 0, done: 0, cancelled: 0 };
  for (const t of dayTasks.value) c[t.status]++;
  return c;
});
const totalCount = computed(() => dayTasks.value.length);
const bar = computed(() =>
  (["done", "todaydone", "inprogress", "todo", "cancelled"] as Status[])
    .map((s) => ({ s, n: counts.value[s] }))
    .filter((x) => x.n > 0),
);
const countLine = computed(() => {
  const c = counts.value;
  const parts = [`${c.done} done`];
  if (c.todaydone) parts.push(`${c.todaydone} today done`);
  if (c.inprogress) parts.push(`${c.inprogress} in progress`);
  parts.push(`${c.todo} to do`);
  if (c.cancelled) parts.push(`${c.cancelled} cancelled`);
  return parts.join(" · ");
});
const hours = computed(() => workingRangesOf(date.value));
const sstate = computed(() => suggestState(props.tab, date.value, props.today));
const suggestion = computed(() => (sstate.value.kind === "ok" ? sstate.value.suggestion : null));
/** The tasks of the suggestion: this file's day, or every open file's. */
const plan = computed(() => (sstate.value.kind === "ok" ? sstate.value.plan : null));
const bySource = computed(() => {
  const src = sstate.value.kind === "ok" ? sstate.value.source : "local";
  return src === "grok" ? "Grok plan" : src === "manual" ? "Your plan" : "Suggested plan";
});
const reasons = computed(() => (sstate.value.kind === "ok" ? sstate.value.grok?.reasons : undefined));
const emptyKind = computed(() => (sstate.value.kind === "noDay" || sstate.value.kind === "empty" ? sstate.value.kind : null));
/** "ends 17:45 · 1h10 after hours" for the suggested plan. */
const planEnd = computed(() => {
  const bs = suggestion.value?.blocks ?? [];
  if (!bs.length) return "";
  const end = Math.max(...bs.map((b) => b.end));
  const over = bs.filter((b) => b.overtime).reduce((n, b) => n + b.end - b.start, 0);
  return `ends ${formatTime(end)}` + (over ? ` · ${fmtMinutes(over)} after hours` : "");
});
/** Groups listed under the agenda: only the backlog while the suggested plan is shown. */
const listGroups = computed<GroupView[]>(() => (suggestion.value ? (backlogGroup.value ? [backlogGroup.value] : []) : groups.value));

/** File line number (1-based) of every task. */
const lineOf = computed(() => {
  const m = new Map<string, number>();
  lineMap(props.tab.doc).forEach((l, i) => {
    if (l.kind === "task") m.set(l.id, i + 1);
  });
  return m;
});

// ---------- navigation ----------

function go(delta: number): void {
  props.tab.viewDate = addDays(date.value, delta);
  props.tab.focusTarget = { type: "day", date: props.tab.viewDate };
}
function goToday(): void {
  props.tab.viewDate = props.today;
  props.tab.focusTarget = { type: "day", date: props.today };
}

// ---------- roll over ----------

const rollCount = computed(() => (day.value ? rollableTasksOf(props.tab.doc, day.value).length : 0));
const rollTargets = computed(() =>
  rollCount.value > 0 && date.value <= props.today ? rolloverTargets(date.value, workspace.settings.workingDays) : [],
);
function rollover(to: string): void {
  actions.rollover(props.tab, date.value, workspace.settings.workingDays, to);
}

// ---------- checking ----------

let anchorId: string | null = null;

function onRowCheck(id: string, e: MouseEvent): void {
  if (e.shiftKey && anchorId && anchorId !== id) {
    const ids = visibleIds.value;
    const a = ids.indexOf(anchorId);
    const b = ids.indexOf(id);
    if (a !== -1 && b !== -1) {
      const want = !props.tab.checked.includes(id);
      setChecked(props.tab, ids.slice(Math.min(a, b), Math.max(a, b) + 1), want);
      anchorId = id;
      return;
    }
  }
  setChecked(props.tab, [id]);
  anchorId = id;
}

function groupState(g: GroupView): "on" | "mixed" | "" {
  const n = g.tasks.filter((t) => props.tab.checked.includes(t.id)).length;
  if (n === 0) return "";
  return n === g.tasks.length ? "on" : "mixed";
}
function toggleGroup(g: GroupView): void {
  setChecked(
    props.tab,
    g.tasks.map((t) => t.id),
    groupState(g) !== "on",
  );
}
function groupMeta(g: GroupView): string {
  const n = g.tasks.length;
  const parts = [`${n} ${n === 1 ? "task" : "tasks"}`];
  const done = g.tasks.filter((t) => t.status === "done").length;
  const canc = g.tasks.filter((t) => t.status === "cancelled").length;
  if (done) parts.push(`${done} done`);
  if (canc) parts.push(`${canc} cancelled`);
  return parts.join(" · ");
}

// ---------- drafts ----------

function draftIn(target: Target): { afterId: string | null } | null {
  const d = props.tab.draft;
  if (!d) return null;
  if (d.target.type !== target.type) return null;
  if (d.target.type === "day" && target.type === "day" && d.target.date !== target.date) return null;
  return d;
}
/** Where the draft of a container renders: after a visible task, else at the end ("end"). */
function draftSlot(target: Target, tasks: Task[]): string | null {
  const d = draftIn(target);
  if (!d) return null;
  return d.afterId && tasks.some((t) => t.id === d.afterId) ? d.afterId : "end";
}
const dayDraftSlot = computed(() => draftSlot(dayTarget.value, dayTasks.value));
const backlogDraftSlot = computed(() => draftSlot(backlogTarget, backlogGroup.value?.tasks ?? []));
function slotOf(g: GroupView): string | null {
  return g.backlog ? backlogDraftSlot.value : dayDraftSlot.value;
}
const draftKey = computed(() => `${props.tab.draft?.afterId ?? "end"}`);

function addTask(): void {
  props.tab.editingId = null;
  props.tab.draft = { target: { type: "day", date: date.value }, afterId: null };
}
function addToBacklog(): void {
  props.tab.editingId = null;
  props.tab.draft = { target: { type: "backlog" }, afterId: null };
}

</script>

<template>
  <div class="viewmode">
    <!-- ================= list ================= -->
    <section class="lp glass">
      <header class="lhd">
        <h1 class="h1">{{ title }}</h1>
        <span class="meta">
          {{ subtitle }}
          <template v-if="totalCount">· <b>{{ counts.done }} / {{ totalCount }}</b> done</template>
        </span>
        <span class="nav">
          <button class="btn small ghost navb" title="Previous day" @click="go(-1)">‹</button>
          <button v-if="!isToday" class="btn small" title="Back to today" @click="goToday">Today</button>
          <button class="btn small ghost navb" title="Next day" @click="go(1)">›</button>
        </span>
        <span v-if="suggestion" class="plan" :class="{ late: planEnd.includes('after') }">✦ {{ bySource }} · {{ planEnd }}</span>
        <span class="spacer"></span>
        <button
          v-for="(to, i) in rollTargets"
          :key="to"
          class="roll"
          :class="{ alt: i > 0 }"
          :title="`Move the ${rollCount} open tasks to ${longLabel(to)} (Ctrl+R)`"
          @click="rollover(to)"
        >
          <template v-if="i === 0">↪ Roll over {{ rollCount }} → {{ shortLabel(to) }}</template>
          <template v-else>or → {{ shortLabel(to) }}</template>
        </button>
      </header>

      <div v-if="totalCount" class="stripe">
        <span>{{ countLine }}</span>
        <span class="bar">
          <i v-for="x in bar" :key="x.s" :class="x.s" :style="{ flex: x.n }"></i>
        </span>
      </div>

      <DropChips v-if="ui.drag" :date="date" :today="today" />

      <div class="list">
        <SuggestEmpty v-if="emptyKind" class="lempty" :tab="tab" :date="date" :today="today" :kind="emptyKind" compact />
        <AgendaList
          v-if="suggestion && plan"
          :tab="tab"
          :plan="plan"
          :target="dayTarget"
          :suggestion="suggestion"
          :ranges="hours.ranges"
          :is-today="isToday"
          :line-of="lineOf"
          :reasons="reasons"
          @check="onRowCheck"
        />
        <DraftRow
          v-if="suggestion && day && dayDraftSlot"
          :key="'draft-agenda-' + draftKey"
          class="draftrow"
          :tab="tab"
          :target="dayTarget"
          :after-id="null"
        />
        <div v-else-if="!dayGroups.length && !emptyKind && !suggestion" class="empty">
          <b>{{ day ? "Nothing planned yet" : "No plan for this day" }}</b>
          <span>Add a task below, or drag tasks from the backlog onto a day chip.</span>
        </div>

        <template v-for="g in listGroups" :key="g.key">
          <div class="grp" :class="{ bk: g.backlog }">
            <div class="grh" :class="{ on: groupState(g) === 'on' }">
              <span
                class="cb"
                :class="groupState(g)"
                role="checkbox"
                :aria-checked="groupState(g) === 'on' ? 'true' : groupState(g) === 'mixed' ? 'mixed' : 'false'"
                title="Check the whole group"
                @click="toggleGroup(g)"
              ></span>
              <span class="gn">{{ g.label }}</span>
              <span class="gm">{{ groupMeta(g) }}</span>
              <span class="gl"></span>
              <span v-if="groupState(g) === 'on'" class="ga">✓ whole group</span>
              <button v-if="g.backlog" class="btn small ghost" title="Add a task to the backlog" @click="addToBacklog">+ Add</button>
            </div>
            <template v-for="t in g.tasks" :key="t.id">
              <TaskListRow
                :tab="tab"
                :task="t"
                :target="g.target"
                :line="lineOf.get(t.id) ?? null"
                :suggested-at="suggestion?.startOf.get(t.id) ?? null"
                @check="onRowCheck(t.id, $event)"
              />
              <DraftRow
                v-if="slotOf(g) === t.id"
                :key="'draft-' + draftKey"
                class="draftrow"
                :tab="tab"
                :target="g.target"
                :after-id="t.id"
              />
            </template>
            <DraftRow
              v-if="g.backlog && backlogDraftSlot === 'end'"
              :key="'draft-bk-' + draftKey"
              class="draftrow"
              :tab="tab"
              :target="backlogTarget"
              :after-id="null"
            />
          </div>
          <!-- end-of-day draft sits after the last day group, before the backlog -->
          <DraftRow
            v-if="!g.backlog && g === dayGroups[dayGroups.length - 1] && dayDraftSlot === 'end'"
            :key="'draft-day-' + draftKey"
            class="draftrow"
            :tab="tab"
            :target="dayTarget"
            :after-id="null"
          />
        </template>
        <DraftRow
          v-if="!dayGroups.length && dayDraftSlot === 'end'"
          :key="'draft-empty-' + draftKey"
          class="draftrow"
          :tab="tab"
          :target="dayTarget"
          :after-id="null"
        />
      </div>

      <footer class="lfoot">
        <button class="btn small add" title="Add a task to this day (Ctrl+N)" @click="addTask">+ Add task</button>
        <span class="hints">Click a row to select · Shift click range · <kbd>Ctrl A</kbd> all · <kbd>Esc</kbd> clear</span>
      </footer>
    </section>

    <!-- ================= right column ================= -->
    <DayPanel v-if="ui.wide" :tab="tab" :date="date" :today="today" />
  </div>
</template>

<style scoped>
.viewmode {
  display: flex;
  gap: 16px;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  min-width: 0;
}
.lp {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 16px;
  background: rgba(255, 255, 255, 0.66);
}
.h1 {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 20px;
  letter-spacing: -0.02em;
  white-space: nowrap;
  color: var(--ink);
}
.lhd {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 42px;
  padding: 0 6px 0 10px;
  flex: none;
  flex-wrap: wrap;
}
.meta {
  font-size: 13px;
  color: var(--ink-2);
  white-space: nowrap;
}
.meta b {
  color: var(--ink);
}
.nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.navb {
  width: 26px;
  padding: 0;
  justify-content: center;
  font-size: 16px;
}
.spacer {
  flex: 1;
}
.plan {
  font: 800 12px var(--sans);
  color: var(--oc-dark-blue);
  background: rgba(222, 237, 243, 0.9);
  border: 1px dashed rgba(17, 138, 178, 0.5);
  border-radius: 999px;
  padding: 3px 10px;
  white-space: nowrap;
}
.plan.late {
  color: var(--red-d);
  border-color: rgba(239, 71, 111, 0.5);
  background: rgba(239, 71, 111, 0.07);
}
.lempty {
  margin: 8px 6px 12px;
}
.roll {
  height: 32px;
  padding: 0 13px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 700;
  font-size: 12.5px;
  color: var(--oc-dark-blue);
  background: #fff;
  border: 1px solid rgba(14, 110, 142, 0.25);
  white-space: nowrap;
}
.roll:hover {
  background: var(--oc-pale-blue);
}
.roll.alt {
  background: rgba(255, 255, 255, 0.6);
  color: var(--ink-2);
  font-weight: 600;
}
.stripe {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 10px 8px;
  font-size: 12px;
  color: var(--ink-3);
  flex: none;
  white-space: nowrap;
}
.bar {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: rgba(31, 36, 48, 0.07);
  display: flex;
  overflow: hidden;
  gap: 2px;
}
.bar i {
  display: block;
  height: 100%;
}
.bar i.done {
  background: var(--oc-mint);
}
.bar i.todaydone {
  background: var(--td-mid);
}
.bar i.inprogress {
  background: var(--oc-yellow);
}
.bar i.todo {
  background: var(--oc-blue);
}
.bar i.cancelled {
  background: var(--oc-red);
}
.list {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding-right: 2px;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 28px 12px;
  font-size: 13px;
  color: var(--ink-2);
  text-align: center;
}
.empty b {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
}
.grp {
  margin-top: 2px;
}
.grp.bk {
  margin-top: 10px;
  padding-top: 4px;
  border-top: 1px dashed rgba(31, 36, 48, 0.1);
}
.grh {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 28px;
  padding: 0 12px;
  font-size: 11.5px;
  color: var(--ink-3);
}
.grh .cb {
  width: 17px;
  height: 17px;
  border-radius: 5px;
}
.gn {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 10.5px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--ink-2);
}
.grh.on .gn {
  color: var(--oc-dark-blue);
}
.gm {
  font-weight: 700;
  white-space: nowrap;
}
.gl {
  flex: 1;
  height: 0;
  border-top: 1px solid rgba(31, 36, 48, 0.07);
}
.ga {
  font-weight: 800;
  color: var(--oc-dark-blue);
  white-space: nowrap;
}
.draftrow {
  padding-left: 42px;
}
.lfoot {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 4px 0;
  font-size: 12px;
  color: var(--ink-3);
  flex: none;
  flex-wrap: wrap;
}
.add {
  color: var(--oc-dark-blue);
}
</style>
