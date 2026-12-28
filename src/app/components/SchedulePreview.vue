<script setup lang="ts">
/**
 * Right column of the Schedules mode: the recurring events on a Mon…Sun grid
 * over the working hours (non-working time hatched), and the line syntax.
 */
import { computed } from "vue";
import { weekdayOf } from "@/core/dates";
import { formatTime, rangesOf } from "@/core/hours";
import { fmtMinutes } from "@/core/stats";
import type { ScheduleEntry } from "@/core/schedule";
import { DEFAULT_TASK_MINUTES } from "@/core/suggest";
import { workspace } from "../workspace";

const props = defineProps<{ entries: ScheduleEntry[]; today: string }>();

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const GRID_PX = 380;

const todayIdx = computed(() => weekdayOf(props.today));
const ranges = computed(() => DAYS.map((_, i) => rangesOf(workspace.settings.workingHours, i)));

/** Whole hours shown: all working hours and all events. */
const span = computed(() => {
  let lo = 24 * 60;
  let hi = 0;
  for (const rs of ranges.value) for (const r of rs) (lo = Math.min(lo, r.start)), (hi = Math.max(hi, r.end));
  for (const e of props.entries) (lo = Math.min(lo, e.start)), (hi = Math.max(hi, e.start + (e.duration ?? DEFAULT_TASK_MINUTES)));
  if (lo >= hi) (lo = 9 * 60), (hi = 18 * 60);
  const start = Math.max(0, Math.floor(lo / 60) * 60);
  const end = Math.min(24 * 60, Math.max(start + 60, Math.ceil(hi / 60) * 60));
  return { start, end };
});
const y = (m: number) => ((m - span.value.start) / (span.value.end - span.value.start)) * GRID_PX;

const hours = computed(() => {
  const out: number[] = [];
  for (let m = span.value.start; m <= span.value.end; m += 60) out.push(m);
  return out;
});

const offBands = computed(() =>
  ranges.value.map((rs) => {
    const out: Array<{ top: number; height: number }> = [];
    let cur = span.value.start;
    for (const r of rs) {
      if (r.start > cur) out.push({ top: y(cur), height: y(r.start) - y(cur) });
      cur = Math.max(cur, r.end);
    }
    if (cur < span.value.end) out.push({ top: y(cur), height: y(span.value.end) - y(cur) });
    return out;
  }),
);

const columns = computed(() =>
  DAYS.map((_, i) =>
    props.entries
      .filter((e) => e.days.includes(i))
      .map((e) => {
        const len = e.duration ?? DEFAULT_TASK_MINUTES;
        return {
          key: `${e.line}`,
          top: y(e.start),
          height: Math.max(12, y(e.start + len) - y(e.start) - 1),
          label: `${e.key ?? e.project ?? ""}${e.key ?? e.project ? " " : ""}${e.title}`,
          title: `${formatTime(e.start)} ${e.key ?? e.project ?? ""} ${e.title} · ${e.duration !== null ? fmtMinutes(e.duration) : "no duration"}`,
        };
      }),
  ),
);

const weekMinutes = computed(() => props.entries.reduce((n, e) => n + e.days.length * (e.duration ?? 0), 0));
</script>

<template>
  <aside class="side">
    <div class="card glass week">
      <h3>This week <span>{{ entries.length }} events · {{ fmtMinutes(weekMinutes) }}</span></h3>
      <div class="wg">
        <div class="ruler" :style="{ height: GRID_PX + 'px' }">
          <span v-for="m in hours" :key="m" :style="{ top: y(m) + 'px' }">{{ m / 60 }}</span>
        </div>
        <div v-for="(d, i) in DAYS" :key="d" class="col" :class="{ today: i === todayIdx }">
          <div class="dh">{{ d.slice(0, 2) }}</div>
          <div class="body" :style="{ height: GRID_PX + 'px' }">
            <div v-for="(o, j) in offBands[i]" :key="'o' + j" class="off" :style="{ top: o.top + 'px', height: o.height + 'px' }"></div>
            <div v-for="m in hours" :key="m" class="hl" :style="{ top: y(m) + 'px' }"></div>
            <div v-for="ev in columns[i]" :key="ev.key" class="ev" :style="{ top: ev.top + 'px', height: ev.height + 'px' }" :title="ev.title">
              {{ ev.label }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card glass help">
      <h3>One event per line</h3>
      <code>APP: Daily - 15min @9:15 - Mon-Fri</code>
      <code>Lunch @12:30 - 1h - Weekdays</code>
      <code>Sport @18:00 - 1h - Tue / Thu</code>
      <p>
        <b>@time</b> is required, the duration is optional, the last part lists the days (<i>Monday / Tuesday</i>, <i>Mon-Fri</i>,
        <i>Weekdays</i>, <i>Weekends</i>, <i>Daily</i>; none = every day). <code class="il"># …</code> is a comment.
      </p>
      <p>Each morning, the day's events are written at the top of today in the planning file, once — delete one and it stays deleted.</p>
    </div>
  </aside>
</template>

<style scoped>
.side {
  width: 320px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 2px 2px 12px;
}
.card {
  padding: 14px 14px 12px;
}
h3 {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 15px;
  color: var(--ink);
  margin-bottom: 10px;
}
h3 span {
  font: 600 11.5px var(--sans);
  color: var(--ink-3);
}
.wg {
  display: flex;
  gap: 2px;
}
.ruler {
  position: relative;
  width: 18px;
  flex: none;
  margin-top: 20px;
}
.ruler span {
  position: absolute;
  right: 3px;
  transform: translateY(-50%);
  font: 700 9.5px var(--sans);
  color: var(--ink-3);
}
.col {
  flex: 1;
  min-width: 0;
}
.dh {
  height: 20px;
  text-align: center;
  font: 800 11px var(--sans);
  color: var(--ink-3);
}
.col.today .dh {
  color: var(--oc-dark-blue);
}
.body {
  position: relative;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.6);
}
.col.today .body {
  background: rgba(222, 237, 243, 0.7);
}
.off {
  position: absolute;
  left: 0;
  right: 0;
  background: repeating-linear-gradient(135deg, rgba(31, 36, 48, 0.05) 0 4px, transparent 4px 8px);
}
.hl {
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px dashed rgba(31, 36, 48, 0.07);
}
.ev {
  position: absolute;
  left: 1px;
  right: 1px;
  border-radius: 4px;
  background: var(--oc-dark-blue);
  color: #fff;
  font: 700 9px/11px var(--sans);
  padding: 1px 3px;
  overflow: hidden;
  word-break: break-word;
  z-index: 1;
}
.help code {
  display: block;
  font: 11.5px var(--mono);
  color: var(--ink);
  background: rgba(255, 255, 255, 0.7);
  border-radius: 6px;
  padding: 3px 7px;
  margin-bottom: 4px;
}
.help code.il {
  display: inline;
  padding: 0 4px;
}
.help p {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-2);
}
</style>
