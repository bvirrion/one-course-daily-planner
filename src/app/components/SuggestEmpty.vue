<script setup lang="ts">
/**
 * Shown by "Suggest my day" when there is nothing to lay out: the day is not
 * in the file (offer to add its week), or it has no task (offer to roll over
 * the open tasks of the last day that has some).
 */
import { computed } from "vue";
import { WEEKDAY_NAMES } from "@/core/model";
import { formatDayLabel, fromISO, mondayOf, weekdayOf } from "@/core/dates";
import { rollableTasksOf } from "@/core/ops";
import { actions, type TabState } from "../state";
import { applyTodaySchedules, workspace } from "../workspace";

const props = defineProps<{ tab: TabState; date: string; today: string; kind: "noDay" | "empty"; compact?: boolean }>();

const dayName = computed(() => `${WEEKDAY_NAMES[weekdayOf(props.date)]} ${fromISO(props.date).getDate()}`);

/** The most recent earlier day with tasks to roll over. */
const source = computed(() => {
  let best: { date: string; count: number } | null = null;
  for (const w of props.tab.doc.weeks)
    for (const d of w.days) {
      if (d.date >= props.date || (best && d.date <= best.date)) continue;
      const count = rollableTasksOf(props.tab.doc, d).length;
      if (count) best = { date: d.date, count };
    }
  return best;
});

function addWeek(): void {
  actions.ensureWeek(props.tab, mondayOf(props.date));
  if (props.date === props.today) applyTodaySchedules(props.tab, props.today);
}
function roll(): void {
  if (source.value) actions.rollover(props.tab, source.value.date, workspace.settings.workingDays, props.date);
}
</script>

<template>
  <div class="sgempty" :class="{ compact }">
    <template v-if="kind === 'noDay'">
      <b>No {{ dayName }} in this file yet</b>
      <p>Suggest my day lays out the tasks written under that day.</p>
      <button class="btn small primary" @click="addWeek">Add this week</button>
    </template>
    <template v-else>
      <b>Nothing to lay out on {{ dayName }}</b>
      <p v-if="source">{{ source.count }} open task{{ source.count === 1 ? "" : "s" }} on {{ formatDayLabel(source.date) }}.</p>
      <p v-else>Add tasks under {{ WEEKDAY_NAMES[weekdayOf(date)] }} first.</p>
      <button v-if="source" class="btn small primary" @click="roll">
        Roll over {{ source.count }} from {{ formatDayLabel(source.date) }} →
      </button>
    </template>
  </div>
</template>

<style scoped>
.sgempty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  padding: 18px 16px;
  border: 1.5px dashed rgba(17, 138, 178, 0.4);
  border-radius: 14px;
  background: rgba(222, 237, 243, 0.45);
  color: var(--ink-2);
  font-size: 12.5px;
}
.sgempty.compact {
  padding: 12px;
}
.sgempty b {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 14px;
  color: var(--ink);
}
.sgempty p {
  margin: 0;
  line-height: 1.4;
}
.sgempty .btn {
  margin-top: 4px;
}
</style>
