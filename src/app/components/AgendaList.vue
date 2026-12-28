<script setup lang="ts">
/**
 * View-mode list while "Suggest my day" is on: the day's tasks as a schedule,
 * sorted by suggested time, with a time column, free gaps, breaks, a "now"
 * divider, and the tasks that were not scheduled at the end. Each task is
 * still a TaskListRow (checkbox, status, edit, right-click, drag). With the
 * "All files" scope, tasks of another file are shown with their own file's
 * row (status and edit go to that file), without checkbox, drag or menu.
 */
import { computed } from "vue";
import type { Target, Task } from "@/core/model";
import { isTask } from "@/core/model";
import { formatTime, type Range } from "@/core/hours";
import type { Suggestion, SuggestBlock } from "@/core/suggest";
import { fmtMinutes } from "@/core/stats";
import type { TabState } from "../state";
import type { PlanDay } from "../planDay";
import { ui } from "../ui";
import TaskListRow from "./TaskListRow.vue";

const props = defineProps<{
  tab: TabState;
  /** The tasks laid out: this file's day, or every open file's merged. */
  plan: PlanDay;
  target: Target;
  suggestion: Suggestion;
  ranges: Range[];
  isToday: boolean;
  lineOf: Map<string, number>;
  /** Why Grok left a task out, by task id. */
  reasons?: Map<string, string>;
}>();
const emit = defineEmits<{ (e: "check", id: string, ev: MouseEvent): void }>();

type Entry =
  | { kind: "task"; key: string; block: SuggestBlock; task: Task; parallel: boolean }
  | { kind: "cont"; key: string; block: SuggestBlock; task: Task; parallel: boolean }
  | { kind: "gap"; key: string; label: string; minutes: number; brk: boolean }
  | { kind: "now"; key: string; label: string };

const taskById = computed(() => {
  const m = new Map<string, Task>();
  for (const l of props.plan.items) if (isTask(l)) m.set(l.id, l);
  return m;
});

/** What a TaskListRow needs for a task of the plan: its own file's tab and task. */
function rowOf(t: Task): { tab: TabState; task: Task; foreign?: string; line: number | null } {
  const o = props.plan.owners.get(t.id);
  if (!o || o.tab === props.tab) return { tab: props.tab, task: o?.task ?? t, line: props.lineOf.get(o?.task.id ?? t.id) ?? null };
  return { tab: o.tab, task: o.task, foreign: o.tab.title, line: null };
}

/** Split [a, b) into working ("free") and non-working ("break") pieces. */
function gapPieces(a: number, b: number): Array<{ from: number; to: number; brk: boolean }> {
  const out: Array<{ from: number; to: number; brk: boolean }> = [];
  let cur = a;
  for (const r of props.ranges) {
    if (r.end <= cur) continue;
    if (r.start >= b) break;
    if (r.start > cur) out.push({ from: cur, to: r.start, brk: true });
    const to = Math.min(r.end, b);
    out.push({ from: Math.max(cur, r.start), to, brk: false });
    cur = to;
  }
  if (cur < b) out.push({ from: cur, to: b, brk: true });
  return out;
}

const entries = computed<Entry[]>(() => {
  const out: Entry[] = [];
  const seen = new Set<string>();
  const nowMin = props.isToday ? ui.nowMin : null;
  let nowPlaced = nowMin === null;
  let cursor: number | null = null;
  const lastEnd = props.ranges[props.ranges.length - 1]?.end ?? 24 * 60;
  const placeNow = (before: number) => {
    if (!nowPlaced && nowMin !== null && nowMin <= before) {
      out.push({ kind: "now", key: "now", label: formatTime(nowMin) });
      nowPlaced = true;
    }
  };
  for (const b of props.suggestion.blocks) {
    const task = taskById.value.get(b.taskId);
    if (!task) continue;
    if (cursor !== null && b.start - cursor >= 15) {
      for (const p of gapPieces(cursor, b.start)) {
        if (p.to - p.from < 15 || (p.brk && p.from >= lastEnd)) continue;
        placeNow(p.from);
        out.push({
          kind: "gap",
          key: `gap${p.from}`,
          label: p.brk ? `break ${formatTime(p.from)}–${formatTime(p.to)}` : `free · ${fmtMinutes(p.to - p.from)}`,
          minutes: p.to - p.from,
          brk: p.brk,
        });
      }
    }
    placeNow(b.start);
    const first = !seen.has(b.taskId);
    seen.add(b.taskId);
    // Starts before the previous blocks end: runs in parallel with them.
    const parallel = cursor !== null && b.start < cursor;
    out.push({ kind: first ? "task" : "cont", key: `${b.taskId}:${b.start}`, block: b, task, parallel });
    cursor = Math.max(cursor ?? 0, b.end);
  }
  placeNow(24 * 60);
  return out;
});

/** Tasks not on the schedule: cancelled ones, and what did not fit (the "Remaining" tray). */
const unscheduled = computed(() => {
  const over = new Set(props.suggestion.overflow.map((o) => o.taskId));
  const placed = new Set(props.suggestion.blocks.map((b) => b.taskId));
  return props.plan.items.filter((l): l is Task => isTask(l) && (l.status === "cancelled" || over.has(l.id) || !placed.has(l.id)));
});

const leftOf = computed(() => new Map(props.suggestion.overflow.map((o) => [o.taskId, o.minutes])));
function unLabel(t: Task): string {
  if (t.status === "cancelled") return "cancelled";
  const why = props.reasons?.get(t.id);
  if (why) return `Grok: ${why}`;
  const left = leftOf.value.get(t.id);
  return left ? `remaining · ${fmtMinutes(left)}` : "remaining";
}

const range = (b: SuggestBlock) => `${formatTime(b.start)}–${formatTime(b.end)}`;
</script>

<template>
  <div class="agenda">
    <template v-for="e in entries" :key="e.key">
      <div v-if="e.kind === 'task'" class="agrow" :class="{ over: e.block.overtime, fixed: e.block.fixed }">
        <span class="agt">
          <b>{{ formatTime(e.block.start) }}</b>
          <i>{{ formatTime(e.block.end) }}</i>
        </span>
        <TaskListRow
          v-for="r in [rowOf(e.task)]"
          :key="r.task.id"
          class="agtask"
          :tab="r.tab"
          :task="r.task"
          :target="target"
          :line="r.line"
          :foreign="r.foreign"
          @check="emit('check', r.task.id, $event)"
        />
        <span class="tags">
          <span v-if="e.block.fixed" class="tag fx">fixed</span>
          <span v-if="e.parallel" class="tag" title="Runs at the same time as the task above">parallel</span>
          <span v-if="e.block.parts > 1" class="tag">part 1/{{ e.block.parts }}</span>
          <span v-if="e.block.overtime" class="tag ot">after hours</span>
          <span v-if="e.block.guessed" class="tag" title="No duration written: 30 min assumed">30min?</span>
        </span>
      </div>
      <div v-else-if="e.kind === 'cont'" class="agrow cont" :class="{ over: e.block.overtime }">
        <span class="agt">
          <b>{{ formatTime(e.block.start) }}</b>
          <i>{{ formatTime(e.block.end) }}</i>
        </span>
        <span class="contl">↳ {{ e.task.key ?? e.task.project ?? "" }} {{ e.task.title }} <span class="muted">continued · {{ range(e.block) }}</span></span>
        <span class="tags">
          <span v-if="e.parallel" class="tag" title="Runs at the same time as the task above">parallel</span>
          <span class="tag">part {{ e.block.part }}/{{ e.block.parts }}</span>
          <span v-if="e.block.overtime" class="tag ot">after hours</span>
        </span>
      </div>
      <div v-else-if="e.kind === 'gap'" class="sep" :class="{ brk: e.brk }">
        <span>{{ e.label }}</span>
      </div>
      <div v-else class="nowl">
        <span>now {{ e.label }}</span>
      </div>
    </template>

    <template v-if="unscheduled.length">
      <div class="unh">Remaining</div>
      <div v-for="t in unscheduled" :key="t.id" class="agrow un">
        <span class="agt"><i>—</i></span>
        <TaskListRow
          v-for="r in [rowOf(t)]"
          :key="r.task.id"
          class="agtask"
          :tab="r.tab"
          :task="r.task"
          :target="target"
          :line="r.line"
          :foreign="r.foreign"
          @check="emit('check', r.task.id, $event)"
        />
        <span class="tags">
          <span class="tag" :title="reasons?.get(t.id)">{{ unLabel(t) }}</span>
        </span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.agenda {
  display: flex;
  flex-direction: column;
  padding: 4px 0 8px;
}
.agrow {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  border-radius: 10px;
}
.agt {
  flex: none;
  width: 58px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  padding-right: 10px;
  border-right: 2px solid rgba(17, 138, 178, 0.35);
  font-variant-numeric: tabular-nums;
  line-height: 15px;
  align-self: stretch;
  justify-content: center;
}
.agt b {
  font: 800 13px var(--sans);
  color: var(--oc-dark-blue);
}
.agt i {
  font: 600 11px var(--sans);
  font-style: normal;
  color: var(--ink-3);
}
.agrow.fixed .agt {
  border-right-color: var(--oc-dark-blue);
}
.agrow.over .agt {
  border-right-color: var(--oc-red);
}
.agrow.over .agt b {
  color: var(--red-d);
}
.agtask {
  flex: 1;
  min-width: 0;
}
.tags {
  flex: none;
  display: flex;
  gap: 4px;
}
.tag {
  font: 700 10.5px var(--sans);
  color: var(--ink-3);
  background: rgba(31, 36, 48, 0.05);
  border-radius: 999px;
  padding: 1px 7px;
  white-space: nowrap;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag.fx {
  color: #fff;
  background: var(--oc-dark-blue);
}
.tag.ot {
  color: var(--red-d);
  background: rgba(239, 71, 111, 0.1);
}
.agrow.cont {
  min-height: 30px;
}
.contl {
  flex: 1;
  min-width: 0;
  padding-left: 34px;
  font: 13px var(--mono);
  color: var(--ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.contl .muted {
  font-family: var(--sans);
  font-size: 11.5px;
  color: var(--ink-3);
}
.sep {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 22px;
  padding-left: 66px;
  font: 700 11px var(--sans);
  color: var(--oc-blue);
}
.sep::after {
  content: "";
  flex: 1;
  border-top: 1.5px dashed rgba(17, 138, 178, 0.3);
}
.sep.brk {
  color: var(--ink-3);
}
.sep.brk::after {
  border-top-style: dotted;
  border-color: rgba(31, 36, 48, 0.18);
}
.nowl {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 20px;
  padding-left: 4px;
}
.nowl span {
  font: 800 10.5px var(--sans);
  color: #fff;
  background: var(--oc-red);
  border-radius: 999px;
  padding: 1px 7px;
  white-space: nowrap;
}
.nowl::after {
  content: "";
  flex: 1;
  border-top: 2px solid var(--oc-red);
}
.unh {
  margin: 12px 0 4px 66px;
  font: 800 11px var(--sans);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-3);
}
.agrow.un {
  opacity: 0.75;
}
</style>
