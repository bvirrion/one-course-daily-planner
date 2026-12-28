<script setup lang="ts">
/**
 * Drop targets shown while tasks are dragged in the view: every day of the
 * shown week, next Monday, and the Backlog. selection.ts hit-tests the
 * `data-drop` attributes and performs the move.
 */
import { computed } from "vue";
import { addDays, fromISO, mondayOf } from "@/core/dates";
import { ui } from "../ui";

const props = defineProps<{ date: string; today: string }>();

const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const days = computed(() => {
  const monday = mondayOf(props.date);
  return Array.from({ length: 8 }, (_, i) => {
    const iso = addDays(monday, i);
    return {
      iso,
      label: `${i === 7 ? "Next Mon" : SHORT[i]} ${fromISO(iso).getDate()}`,
      today: iso === props.today,
      shown: iso === props.date,
    };
  });
});
const count = computed(() => ui.drag?.ids.length ?? 0);
</script>

<template>
  <div class="dropchips">
    <span class="lbl">Move {{ count }} {{ count === 1 ? "task" : "tasks" }} to</span>
    <span
      v-for="d in days"
      :key="d.iso"
      class="chip-drop"
      :class="{ today: d.today, shown: d.shown }"
      :data-drop="d.iso"
      >{{ d.label }}</span
    >
    <span class="chip-drop backlog" data-drop="backlog">Backlog</span>
  </div>
</template>

<style scoped>
.dropchips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  margin: 0 0 6px;
  border-radius: 14px;
  background: rgba(222, 237, 243, 0.55);
  border: 1px dashed rgba(17, 138, 178, 0.35);
  flex: none;
}
.lbl {
  font-size: 12px;
  font-weight: 800;
  color: var(--oc-dark-blue);
  margin-right: 4px;
  white-space: nowrap;
}
.chip-drop {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--oc-dark-blue);
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.95);
  box-shadow: 0 6px 16px -10px rgba(31, 36, 48, 0.4), inset 0 1px 0 #fff;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  cursor: copy;
}
.chip-drop.today {
  border-color: rgba(17, 138, 178, 0.55);
}
.chip-drop.shown {
  color: var(--ink-3);
}
.chip-drop.backlog {
  margin-left: auto;
  color: var(--ink-2);
}
.chip-drop.drop-hot {
  border-radius: 999px;
  color: #fff;
  background: var(--oc-dark-blue) !important;
}
</style>
