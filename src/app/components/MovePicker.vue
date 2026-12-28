<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { Target } from "@/core/model";
import { addDays, formatDayLabel, mondayOf, todayISO } from "@/core/dates";
import { addTask as opsAddTask, findTask, rolloverTarget } from "@/core/ops";
import { actions, mutate, type TabState } from "../state";
import { workspace } from "../workspace";
import { ui } from "../ui";

const props = defineProps<{ tab: TabState; taskIds: string[] }>();

interface Option {
  label: string;
  hint?: string;
  run: () => void;
}

const filter = ref("");
const active = ref(0);
const input = ref<HTMLInputElement | null>(null);
onMounted(() => input.value?.focus());

const located = computed(() => (props.taskIds.length === 1 ? findTask(props.tab.doc, props.taskIds[0]!) : null));

function toTarget(t: Target): void {
  actions.moveTasks(props.tab, props.taskIds, t);
  ui.movePickerFor = null;
}

function toFile(dst: TabState): void {
  const tasks = props.taskIds.map((id) => findTask(props.tab.doc, id)?.task).filter((t) => t !== undefined);
  if (!tasks.length) return;
  actions.deleteTasks(props.tab, props.taskIds);
  mutate(dst, (d) => {
    for (const { body, status } of tasks) opsAddTask(d, { type: "backlog" }, body, { status });
  });
  ui.movePickerFor = null;
}

const options = computed<Option[]>(() => {
  const today = todayISO();
  const out: Option[] = [];
  const cur = located.value?.target ?? null;
  const isCur = (t: Target) =>
    cur !== null && cur.type === t.type && (t.type === "backlog" || (cur.type === "day" && cur.date === t.date));
  const day = (date: string, label: string, hint?: string) => {
    const t: Target = { type: "day", date };
    if (!isCur(t)) out.push({ label, hint: hint ?? formatDayLabel(date), run: () => toTarget(t) });
  };
  day(today, "Today");
  day(addDays(today, 1), "Tomorrow");
  const nw = rolloverTarget(today, workspace.settings.workingDays);
  if (nw !== addDays(today, 1)) day(nw, "Next working day");
  const nextMon = addDays(mondayOf(today), 7);
  day(nextMon, "Next Monday");
  if (!isCur({ type: "backlog" })) out.push({ label: "Backlog", run: () => toTarget({ type: "backlog" }) });
  const monday = mondayOf(today);
  for (let i = 0; i < 14; i++) {
    const d = addDays(monday, i);
    if ([today, addDays(today, 1), nw, nextMon].includes(d)) continue;
    day(d, formatDayLabel(d), i < 7 ? "this week" : "next week");
  }
  for (const other of workspace.tabs) {
    if (other.id === props.tab.id || !other.loaded || other.missing) continue;
    out.push({ label: `→ ${other.title}`, hint: "other file, backlog", run: () => toFile(other) });
  }
  return out;
});

const shown = computed(() => {
  const q = filter.value.trim().toLowerCase();
  if (!q) return options.value;
  return options.value.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q));
});

function onKey(e: KeyboardEvent): void {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    active.value = Math.min(active.value + 1, shown.value.length - 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    active.value = Math.max(active.value - 1, 0);
  } else if (e.key === "Enter") {
    e.preventDefault();
    shown.value[active.value]?.run();
  } else if (e.key === "Escape") {
    e.preventDefault();
    ui.movePickerFor = null;
  }
}
</script>

<template>
  <div class="overlay" @click="ui.movePickerFor = null">
    <div class="dialog picker" @click.stop>
      <h2>Move {{ located ? `“${located.task.title}”` : `${taskIds.length} tasks` }} to…</h2>
      <input ref="input" v-model="filter" class="input" placeholder="Type to filter, ↑↓ Enter" @keydown="onKey" @input="active = 0" />
      <div class="list">
        <button v-for="(o, i) in shown" :key="o.label + (o.hint ?? '')" :class="{ active: i === active }" @mouseenter="active = i" @click="o.run()">
          <span>{{ o.label }}</span>
          <span v-if="o.hint" class="muted hint">{{ o.hint }}</span>
        </button>
        <p v-if="!shown.length" class="muted">No match.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker {
  width: min(420px, calc(100vw - 32px));
}
.picker h2 {
  font-size: 15px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.list {
  margin-top: 8px;
  max-height: 48vh;
  overflow: auto;
}
.list button {
  display: flex;
  width: 100%;
  justify-content: space-between;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 13px;
  text-align: left;
}
.list button.active {
  background: var(--select-bg);
}
.hint {
  font-size: 12px;
}
</style>
