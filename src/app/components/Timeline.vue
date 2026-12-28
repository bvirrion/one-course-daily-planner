<script setup lang="ts">
/**
 * Vertical time line of a day, on a fixed scale (1h = 64 px) in a scrolling
 * column: the working hours (non-working time hatched), a red "now" line when
 * the day is today, and either the anchored tasks (dark-blue blocks) or, when
 * "Suggest my day" is on, the suggested layout of every task (fixed ones
 * solid, suggested ones light and dashed, after-hours ones red-hatched).
 *
 * The suggested layout can be adjusted by hand: click / Ctrl+click blocks to
 * select them, drag to move (15-min steps; dropped over another block, both
 * run in parallel, side by side), drag a block's bottom edge to resize, drop
 * a block on "Remaining" to take it off the day, drag a Remaining card onto
 * the grid to place it. Blocks fixed by an @time in the file do not move.
 *
 * With the "All files" scope the suggestion holds the tasks of every open file;
 * those of another file carry a small file badge.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Day, Status, Task } from "@/core/model";
import { isTask } from "@/core/model";
import type { Range } from "@/core/hours";
import { formatTime } from "@/core/hours";
import { layoutEnd, type Suggestion } from "@/core/suggest";
import { blockKey, moveBlocks, placeTask, resizeBlock, snap, SNAP, unplaceBlocks, type ManualPlan } from "@/core/manualPlan";
import { timelineOf, fmtMinutes } from "@/core/stats";
import { formatDuration } from "@/core/duration";
import type { TabState } from "../state";
import { ui } from "../ui";
import { editManual } from "../manualPlan";
import { foreignFile, type PlanDay } from "../planDay";
import SuggestEmpty from "./SuggestEmpty.vue";

const props = defineProps<{
  tab: TabState;
  date: string;
  today: string;
  day: Day | null;
  isToday: boolean;
  ranges: Range[];
  off: boolean;
  suggestion: Suggestion | null;
  /** The tasks of the suggestion (this file, or all open files merged). */
  plan: PlanDay | null;
  /** Why Grok left a task out, by task id (tooltips of the Remaining tray). */
  reasons?: Map<string, string>;
  /** Why the suggestion is empty, when it is on but there is nothing to lay out. */
  emptyKind: "noDay" | "empty" | null;
}>();

/** Pixels per minute: 1h = 64 px, a 15-min block = 16 px. */
const PX = 64 / 60;
const PAD = 10;

interface Block {
  key: string;
  /** Key of the block in a hand-made layout (task id @ start). */
  bkey: string;
  taskId: string;
  start: number;
  length: number;
  status: Status;
  tag: string | null;
  title: string;
  /** Written priority (1–5), or null. */
  prio: number | null;
  /** Title of the task's file when it is not the active one (All files), else null. */
  file: string | null;
  dur: string;
  fixed: boolean;
  guessed: boolean;
  overtime: boolean;
  part: string;
}

const splitLabel = (label: string) => {
  const m = /^([A-Z][A-Z0-9]*(?:-\d+)?)\s*[:,]\s*(.*)$/.exec(label);
  return m ? { tag: m[1]!, title: m[2]! } : { tag: null, title: label };
};

const blocks = computed<Block[]>(() => {
  if (props.suggestion) {
    return props.suggestion.blocks.map((b, i) => {
      // The task's own parts when it is still in the day (the label is its whole body).
      const t = taskById.value.get(b.taskId);
      const { tag, title } = t ? { tag: t.key ?? t.project, title: t.title } : splitLabel(b.label);
      return {
        key: `${b.taskId}:${i}`,
        bkey: blockKey(b),
        taskId: b.taskId,
        start: b.start,
        length: b.end - b.start,
        status: b.status,
        tag,
        title,
        prio: t?.priority ?? null,
        file: foreignFile(props.plan, b.taskId, props.tab),
        dur: fmtMinutes(b.end - b.start) + (b.guessed ? "?" : ""),
        fixed: b.fixed,
        guessed: b.guessed,
        overtime: b.overtime,
        part: b.parts > 1 ? `${b.part}/${b.parts}` : "",
      };
    });
  }
  return props.day
    ? timelineOf(props.day).map((b) => ({
        key: b.task.id,
        bkey: blockKey({ taskId: b.task.id, start: b.start }),
        taskId: b.task.id,
        start: b.start,
        length: b.length,
        status: b.task.status,
        tag: b.task.key ?? b.task.project,
        title: b.task.title,
        prio: b.task.priority,
        file: null,
        dur: b.task.duration !== null ? formatDuration(b.task.duration) : "",
        fixed: true,
        guessed: false,
        overtime: false,
        part: "",
      }))
    : [];
});

/** Latest time a layout uses (23:00); what does not fit goes to the Remaining tray. */
const limit = computed(() => layoutEnd(props.ranges));

/** Visible range: the working hours ±30 min, widened to fit the blocks. */
const range = computed(() => {
  const first = props.ranges[0]?.start ?? 9 * 60;
  const last = props.ranges[props.ranges.length - 1]?.end ?? 18 * 60;
  let start = Math.floor((first - 30) / 60) * 60;
  let end = Math.ceil((last + 30) / 60) * 60;
  for (const b of blocks.value) {
    start = Math.min(start, Math.floor(b.start / 60) * 60);
    end = Math.max(end, Math.ceil((b.start + b.length) / 60) * 60);
  }
  // A layout can use the evening up to 23:00: show it all, so blocks can be dragged there.
  if (props.suggestion) end = Math.max(end, Math.ceil(limit.value / 60) * 60);
  start = Math.max(0, start);
  end = Math.min(24 * 60, Math.max(end, start + 60));
  return { start, end };
});

const y = (min: number) => PAD + (min - range.value.start) * PX;
const gridHeight = computed(() => (range.value.end - range.value.start) * PX + 2 * PAD);

const hours = computed(() => {
  const out: Array<{ label: string; top: number }> = [];
  for (let m = range.value.start; m <= range.value.end; m += 60) out.push({ label: `${m / 60}:00`, top: y(m) });
  return out;
});

/** Hatched bands outside the working ranges. */
const offBands = computed(() => {
  const { start, end } = range.value;
  if (props.off) return [{ top: y(start), height: y(end) - y(start) }];
  const out: Array<{ top: number; height: number }> = [];
  let cur = start;
  for (const r of props.ranges) {
    if (r.start > cur) out.push({ top: y(cur), height: y(r.start) - y(cur) });
    cur = Math.max(cur, r.end);
  }
  if (cur < end) out.push({ top: y(cur), height: y(end) - y(cur) });
  return out;
});

/** Blocks with lane placement so overlapping blocks sit side by side. */
const placed = computed(() => {
  const sorted = [...blocks.value].sort((a, b) => a.start - b.start || b.length - a.length);
  const out: Array<{ b: Block; lane: number; lanes: number }> = [];
  let cluster: Array<{ b: Block; lane: number; lanes: number }> = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => {
    const n = Math.max(1, laneEnds.length);
    for (const p of cluster) p.lanes = n;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const b of sorted) {
    if (b.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((e) => e <= b.start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = b.start + b.length;
    cluster.push({ b, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, b.start + b.length);
  }
  flush();
  return out.map(({ b, lane, lanes }) => {
    const top = y(Math.max(b.start, range.value.start));
    const height = Math.max(18, y(Math.min(b.start + b.length, range.value.end)) - top - 2);
    return {
      b,
      time: formatTime(b.start),
      style: {
        top: `${top}px`,
        height: `${height}px`,
        left: `${(lane / lanes) * 100}%`,
        width: `calc(${100 / lanes}% - ${lanes > 1 ? 4 : 0}px)`,
      },
      tall: height >= 38,
    };
  });
});

const nowMin = computed(() => ui.nowMin);
const nowShown = computed(() => props.isToday && nowMin.value >= range.value.start && nowMin.value <= range.value.end);
const nowLabel = computed(() => formatTime(nowMin.value));

/** Open, un-anchored tasks still to be placed (hint shown when no suggestion). */
const toPlace = computed(() => {
  if (!props.day || ui.suggestOn) return { count: 0, minutes: 0 };
  let count = 0;
  let minutes = 0;
  for (const l of props.day.items)
    if (isTask(l) && l.anchor === null && (l.status === "todo" || l.status === "inprogress")) {
      count++;
      minutes += l.duration ?? 0;
    }
  return { count, minutes };
});

/** First free working area (at least 1h30, else the largest) for the hint. */
const freeArea = computed(() => {
  const from = props.isToday ? nowMin.value : 0;
  const busy = blocks.value.map((b) => [b.start, b.start + b.length] as const).sort((a, b) => a[0] - b[0]);
  const gaps: Array<[number, number]> = [];
  for (const r of props.ranges) {
    let cur = Math.max(r.start, from);
    for (const [s, e] of busy) {
      if (e <= cur || s >= r.end) continue;
      if (s > cur) gaps.push([cur, s]);
      cur = Math.max(cur, e);
    }
    if (cur < r.end) gaps.push([cur, r.end]);
  }
  const valid = gaps.filter(([s, e]) => e - s >= 30);
  if (!valid.length) return null;
  const pick = valid.find(([s, e]) => e - s >= 90) ?? valid.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
  return { top: `${y(pick[0]) + 4}px`, height: `${y(pick[1]) - y(pick[0]) - 8}px`, big: pick[1] - pick[0] >= 90 };
});

const overtime = computed(() => {
  const bs = props.suggestion?.blocks.filter((b) => b.overtime) ?? [];
  return bs.reduce((n, b) => n + b.end - b.start, 0);
});
// ----- the Remaining tray: what did not fit by 23:00, or was taken off by hand -----
const taskById = computed(() => {
  const m = new Map<string, Task>();
  for (const l of props.plan?.items ?? props.day?.items ?? []) if (isTask(l)) m.set(l.id, l);
  return m;
});
const remaining = computed(() =>
  (props.suggestion?.overflow ?? []).flatMap((o) => {
    const t = taskById.value.get(o.taskId);
    return t
      ? [
          {
            task: t,
            minutes: o.minutes,
            tag: t.key ?? t.project,
            title: t.title,
            file: foreignFile(props.plan, t.id, props.tab),
            reason: props.reasons?.get(t.id) ?? "",
          },
        ]
      : [];
  }),
);
const remainingMinutes = computed(() => remaining.value.reduce((n, r) => n + r.minutes, 0));

// ----- editing by hand (only while a layout is shown) -----
const scroller = ref<HTMLElement | null>(null);
const gridEl = ref<HTMLElement | null>(null);
const trayEl = ref<HTMLElement | null>(null);
const editable = computed(() => !!props.suggestion && !!props.plan);

/** Selected blocks (keys), for moving several at once. */
const selected = ref<string[]>([]);
watch(
  () => [props.date, ui.suggestOn],
  () => (selected.value = []),
);

type Drag =
  | { kind: "move"; keys: string[]; from: number; delta: number; overTray: boolean }
  | { kind: "resize"; key: string; start: number; end: number }
  | { kind: "place"; taskId: string; minutes: number; start: number | null };
const drag = ref<Drag | null>(null);

/** Minutes since midnight under a pointer at `clientY`. */
function minuteAt(clientY: number): number {
  const top = gridEl.value?.getBoundingClientRect().top ?? 0;
  return range.value.start + (clientY - top - PAD) / PX;
}
function overTray(x: number, yy: number): boolean {
  const r = trayEl.value?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && yy >= r.top && yy <= r.bottom;
}

/** Apply an edit to the layout shown (frozen into a hand-made layout on the first edit). */
function edit(fn: (plan: ManualPlan) => ManualPlan): void {
  if (props.suggestion) editManual(props.tab, props.date, props.suggestion, fn);
}

/**
 * Follow the pointer from a pointerdown: `onMove` runs once the pointer moved
 * a few pixels (and while the grid auto-scrolls near its edges), `onDrop` on
 * release after a drag, `onClick` on release without one.
 */
function track(
  down: PointerEvent,
  onMove: (x: number, yy: number) => void,
  onDrop: (x: number, yy: number) => void,
  onClick: () => void = () => {},
): void {
  if (down.button !== 0) return;
  down.preventDefault();
  const x0 = down.clientX;
  const y0 = down.clientY;
  let started = false;
  let last = { x: x0, y: y0 };
  let raf = 0;
  const scroll = () => {
    const el = scroller.value;
    if (el) {
      const r = el.getBoundingClientRect();
      const step = last.y < r.top + 30 ? -10 : last.y > r.bottom - 30 ? 10 : 0;
      if (step) {
        el.scrollTop += step;
        onMove(last.x, last.y);
      }
    }
    raf = requestAnimationFrame(scroll);
  };
  const move = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    if (!started) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < 4) return;
      started = true;
      document.body.classList.add("is-dragging");
      raf = requestAnimationFrame(scroll);
    }
    e.preventDefault();
    onMove(e.clientX, e.clientY);
  };
  const up = (e: PointerEvent) => {
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    cancelAnimationFrame(raf);
    document.body.classList.remove("is-dragging");
    if (started) onDrop(e.clientX, e.clientY);
    else onClick();
    drag.value = null;
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
}

/** Move the selected blocks (the grabbed one joins the selection). */
function onBlockDown(b: Block, e: PointerEvent): void {
  if (!editable.value || b.fixed) return;
  const keys = selected.value.includes(b.bkey) ? selected.value : e.ctrlKey || e.metaKey || e.shiftKey ? [...selected.value, b.bkey] : [b.bkey];
  const moving = blocks.value.filter((x) => keys.includes(x.bkey));
  const lo = Math.min(...moving.map((x) => x.start));
  const hi = Math.max(...moving.map((x) => x.start + x.length));
  const from = minuteAt(e.clientY);
  track(
    e,
    (x, yy) => {
      if (drag.value?.kind !== "move") selected.value = keys;
      // Same clamping as the edit: the group stays within [0, 23:00].
      const delta = Math.max(-lo, Math.min(limit.value - hi, snap(minuteAt(yy) - from)));
      drag.value = { kind: "move", keys, from, delta, overTray: overTray(x, yy) };
    },
    () => {
      const d = drag.value;
      if (d?.kind !== "move") return;
      if (d.overTray) {
        edit((p) => unplaceBlocks(p, d.keys));
        selected.value = [];
      } else if (d.delta) {
        edit((p) => moveBlocks(p, d.keys, d.delta, limit.value));
        // Keep the moved blocks selected, at their new start.
        selected.value = d.keys.map((k) => {
          const i = k.lastIndexOf("@");
          return `${k.slice(0, i)}@${parseInt(k.slice(i + 1), 10) + d.delta}`;
        });
      }
    },
    () => {
      if (e.ctrlKey || e.metaKey || e.shiftKey)
        selected.value = selected.value.includes(b.bkey) ? selected.value.filter((k) => k !== b.bkey) : [...selected.value, b.bkey];
      else selected.value = [b.bkey];
    },
  );
}

/** Drag the bottom edge of a block: new end, in 15-min steps. */
function onResizeDown(b: Block, e: PointerEvent): void {
  if (!editable.value || b.fixed) return;
  e.stopPropagation();
  track(
    e,
    (_x, yy) => {
      const end = Math.max(b.start + SNAP, Math.min(limit.value, snap(minuteAt(yy))));
      drag.value = { kind: "resize", key: b.bkey, start: b.start, end };
    },
    () => {
      const d = drag.value;
      if (d?.kind === "resize" && d.end !== b.start + b.length) edit((p) => resizeBlock(p, d.key, d.end, limit.value));
    },
  );
}

/** Drag a Remaining card onto the grid. */
function onRemainingDown(r: { task: Task; minutes: number }, e: PointerEvent): void {
  if (!editable.value) return;
  track(
    e,
    (x, yy) => {
      const start = overTray(x, yy) ? null : Math.max(0, Math.min(limit.value - SNAP, snap(minuteAt(yy))));
      drag.value = { kind: "place", taskId: r.task.id, minutes: r.minutes, start };
    },
    () => {
      const d = drag.value;
      if (d?.kind === "place" && d.start !== null) {
        const start = d.start;
        edit((p) => placeTask(p, r.task, start, r.minutes, limit.value));
        selected.value = [blockKey({ taskId: r.task.id, start })];
      }
    },
  );
}

/** Where a block is drawn while it is being dragged or resized. */
function liveOf(b: Block): { start: number; length: number } {
  const d = drag.value;
  if (d?.kind === "move" && !d.overTray && d.keys.includes(b.bkey)) return { start: b.start + d.delta, length: b.length };
  if (d?.kind === "resize" && d.key === b.bkey) return { start: b.start, length: d.end - d.start };
  return { start: b.start, length: b.length };
}
function styleOf(p: (typeof placed.value)[number]): Record<string, string> {
  const live = liveOf(p.b);
  if (live.start === p.b.start && live.length === p.b.length) return p.style;
  const top = y(live.start);
  return { ...p.style, top: `${top}px`, height: `${Math.max(18, y(live.start + live.length) - top - 2)}px` };
}
const moving = (b: Block) => drag.value?.kind === "move" && drag.value.keys.includes(b.bkey);

/** Ghost of a Remaining card being placed on the grid. */
const placeGhost = computed(() => {
  const d = drag.value;
  if (d?.kind !== "place" || d.start === null) return null;
  const top = y(d.start);
  const end = Math.min(d.start + d.minutes, limit.value);
  return { top: `${top}px`, height: `${Math.max(18, y(end) - top - 2)}px`, label: `${formatTime(d.start)}–${formatTime(end)}` };
});

/** A click on the empty grid clears the selection. */
function onGridDown(e: PointerEvent): void {
  if (!(e.target as HTMLElement).closest(".blk")) selected.value = [];
}
function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") selected.value = [];
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

// ----- scrolling: open on "now" (today) or on the first block -----
async function scrollToFocus(): Promise<void> {
  await nextTick();
  const el = scroller.value;
  if (!el) return;
  let target: number;
  if (props.isToday && nowShown.value) target = y(nowMin.value - 60);
  else if (blocks.value.length) target = y(Math.min(...blocks.value.map((b) => b.start))) - 24;
  else target = y(props.ranges[0]?.start ?? range.value.start) - 24;
  el.scrollTop = Math.max(0, target);
}
onMounted(scrollToFocus);
watch(() => [props.date, ui.suggestOn], scrollToFocus);
</script>

<template>
  <div ref="scroller" class="timeline">
    <div ref="gridEl" class="grid" :class="{ editable }" :style="{ height: gridHeight + 'px' }" @pointerdown="onGridDown">
      <div v-for="(o, i) in offBands" :key="'off' + i" class="off" :style="{ top: o.top + 'px', height: o.height + 'px' }"></div>
      <div v-for="h in hours" :key="h.label" class="hr" :style="{ top: h.top + 'px' }">
        <span>{{ h.label }}</span>
      </div>
      <div class="lane">
        <div v-if="toPlace.count && freeArea" class="emptyz" :style="{ top: freeArea.top, height: freeArea.height }">
          <b>{{ toPlace.count }} {{ toPlace.count === 1 ? "task" : "tasks" }}<template v-if="toPlace.minutes">
              · {{ fmtMinutes(toPlace.minutes) }}</template
            >
            to place</b>
          <p v-if="freeArea.big"><strong>Suggest my day</strong> lays them out on your working hours.</p>
        </div>
        <div
          v-for="p in placed"
          :key="p.b.key"
          class="blk"
          :class="[
            p.b.status,
            {
              tall: p.tall,
              sugg: !p.b.fixed,
              guessed: p.b.guessed,
              over: p.b.overtime,
              movable: editable && !p.b.fixed,
              pinned: editable && p.b.fixed,
              sel: selected.includes(p.b.bkey),
              moving: moving(p.b),
              out: moving(p.b) && drag?.kind === 'move' && drag.overTray,
            },
          ]"
          :style="styleOf(p)"
          :data-task-id-tl="p.b.taskId"
          :title="`${p.time} ${p.b.tag ?? ''} ${p.b.title}${p.b.prio ? ' · P' + p.b.prio : ''}${p.b.file ? ' · from ' + p.b.file : ''}${p.b.dur ? ' · ' + p.b.dur : ''}${p.b.part ? ' · part ' + p.b.part : ''}${p.b.overtime ? ' · after hours' : ''}${editable && p.b.fixed ? ' · fixed by @' + p.time + ' in the file' : ''}`"
          @pointerdown="onBlockDown(p.b, $event)"
        >
          <span class="l1">
            <span class="tm">{{ formatTime(liveOf(p.b).start) }}</span>
            <b v-if="p.b.tag" class="tg">{{ p.b.tag }}</b>
            <i v-if="p.b.prio && p.b.prio < 5" class="ppill" :class="`p${p.b.prio}`">P{{ p.b.prio }}</i>
            <span v-if="!p.tall" class="bt">{{ p.b.title }}</span>
            <span class="sp"></span>
            <span v-if="p.b.file" class="fl">{{ p.b.file }}</span>
            <span v-if="p.b.part" class="pt">{{ p.b.part }}</span>
            <span v-if="p.b.dur" class="d">{{ drag?.kind === "resize" && drag.key === p.b.bkey ? fmtMinutes(drag.end - drag.start) : p.b.dur }}</span>
          </span>
          <span v-if="p.tall" class="l2">{{ p.b.title }}</span>
          <span v-if="editable && !p.b.fixed" class="rz" title="Drag to change the length" @pointerdown="onResizeDown(p.b, $event)"></span>
        </div>
        <div v-if="placeGhost" class="ghost" :style="{ top: placeGhost.top, height: placeGhost.height }">
          <span>{{ placeGhost.label }}</span>
        </div>
        <div v-if="nowShown" class="now" :style="{ top: y(nowMin) + 'px' }">
          <span>now {{ nowLabel }}</span>
        </div>
      </div>
      <div v-if="emptyKind" class="emptywrap">
        <SuggestEmpty :tab="tab" :date="date" :today="today" :kind="emptyKind" />
      </div>
    </div>
    <section
      v-if="editable && (remaining.length || drag?.kind === 'move')"
      ref="trayEl"
      class="remain"
      :class="{ hot: drag?.kind === 'move' && drag.overTray }"
    >
      <h3>
        Remaining
        <span v-if="remaining.length">· {{ remaining.length }} {{ remaining.length === 1 ? "task" : "tasks" }} · {{ fmtMinutes(remainingMinutes) }}</span>
      </h3>
      <p v-if="!remaining.length" class="hint">Drop here to take it off the timeline</p>
      <div
        v-for="r in remaining"
        :key="r.task.id"
        class="card"
        :class="[r.task.status, { placing: drag?.kind === 'place' && drag.taskId === r.task.id }]"
        :title="`${r.tag ?? ''} ${r.title}${r.file ? ' · from ' + r.file : ''} · ${fmtMinutes(r.minutes)} left${r.reason ? ' · Grok: ' + r.reason : ''} · drag onto the timeline to place it`"
        @pointerdown="onRemainingDown(r, $event)"
      >
        <b v-if="r.tag" class="tg">{{ r.tag }}</b>
        <span class="bt">{{ r.title }}</span>
        <span v-if="r.file" class="fl">{{ r.file }}</span>
        <i v-if="r.task.priority && r.task.priority < 5" class="ppill" :class="`p${r.task.priority}`">P{{ r.task.priority }}</i>
        <span class="d">{{ fmtMinutes(r.minutes) }}</span>
      </div>
    </section>
    <p v-if="overtime || off" class="foot">
      <span v-if="overtime" class="ot">{{ fmtMinutes(overtime) }} after hours</span>
      <span v-if="off" class="muted">Day off · shown on 9:00-18:00</span>
    </p>
  </div>
</template>

<style scoped>
.timeline {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  margin-right: -8px;
  padding-right: 8px;
}
.grid {
  position: relative;
}
.off {
  position: absolute;
  left: 44px;
  right: 0;
  background: repeating-linear-gradient(135deg, rgba(31, 36, 48, 0.035) 0 6px, transparent 6px 12px);
  border-radius: 6px;
}
.hr {
  position: absolute;
  left: 0;
  right: 0;
  height: 0;
  border-top: 1px solid rgba(31, 36, 48, 0.07);
}
.hr span {
  position: absolute;
  left: 0;
  top: -8px;
  width: 40px;
  font: 700 11.5px var(--sans);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.lane {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 48px;
  right: 2px;
}
.blk {
  position: absolute;
  border-radius: 9px;
  padding: 1px 9px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  font-size: 13px;
  line-height: 16px;
  overflow: hidden;
  background: #0e6e8e;
  color: #fff;
  box-shadow: 0 10px 22px -14px rgba(14, 110, 142, 0.9);
}
.blk.tall {
  justify-content: flex-start;
  padding-top: 4px;
}
.l1 {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
  white-space: nowrap;
}
.l2 {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 17px;
}
.blk .tm {
  font-weight: 800;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.75);
  font-variant-numeric: tabular-nums;
  flex: none;
}
.blk .tg {
  font-weight: 800;
  flex: none;
}
.blk .bt {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.blk .sp {
  flex: 1;
}
.blk .d {
  font-weight: 800;
  font-size: 12px;
  flex: none;
}
.blk .pt {
  font: 800 11px var(--sans);
  opacity: 0.6;
  flex: none;
}
.blk.done {
  background: rgba(6, 214, 160, 0.18);
  color: var(--ink-2);
  border: 1px solid rgba(6, 214, 160, 0.35);
  box-shadow: none;
}
.blk.done .tm {
  color: var(--mint-d);
}
.blk.inprogress {
  box-shadow: inset 3px 0 0 var(--oc-yellow), 0 10px 22px -14px rgba(14, 110, 142, 0.9);
}
.blk.sugg {
  background: rgba(222, 237, 243, 0.95);
  color: var(--ink);
  border: 1.5px dashed rgba(17, 138, 178, 0.55);
  box-shadow: none;
}
.blk.sugg .tm,
.blk.sugg .tg {
  color: var(--oc-dark-blue);
}
.blk.sugg.done {
  background: rgba(6, 214, 160, 0.14);
  border-color: rgba(6, 214, 160, 0.45);
  color: var(--ink-2);
}
.blk.todaydone {
  background: var(--td-bg);
  color: var(--ink-2);
  border: 1px solid var(--td-mid);
  box-shadow: none;
}
.blk.todaydone .tm {
  color: var(--td-ink);
}
.blk.sugg.todaydone {
  background: var(--td-bg);
  border-color: var(--td-mid);
  box-shadow: none;
}
.blk.sugg.inprogress {
  box-shadow: inset 3px 0 0 var(--oc-yellow);
}
.blk.sugg.over {
  background:
    repeating-linear-gradient(135deg, rgba(239, 71, 111, 0.07) 0 6px, transparent 6px 12px),
    rgba(255, 255, 255, 0.9);
  border-color: rgba(239, 71, 111, 0.6);
}
.blk.sugg.over .tm {
  color: var(--red-d);
}
.blk.guessed .d {
  opacity: 0.6;
}
.emptyz {
  position: absolute;
  left: 0;
  right: 0;
  border: 1.5px dashed rgba(17, 138, 178, 0.35);
  border-radius: 14px;
  background: rgba(222, 237, 243, 0.35);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 0 16px;
  font-size: 12.5px;
  color: var(--ink-2);
  overflow: hidden;
}
.emptyz b {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 14px;
  color: var(--ink);
}
.emptyz p {
  margin: 6px 0 0;
  line-height: 1.4;
}
.emptyz strong {
  color: var(--oc-dark-blue);
}
.emptywrap {
  position: absolute;
  top: 40px;
  left: 48px;
  right: 2px;
  z-index: 3;
}
.now {
  position: absolute;
  left: -6px;
  right: 0;
  height: 0;
  border-top: 2px solid var(--oc-red);
  z-index: 2;
  pointer-events: none;
}
.now::before {
  content: "";
  position: absolute;
  left: -2px;
  top: -6px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--oc-red);
}
.now span {
  position: absolute;
  right: 0;
  top: -9px;
  font: 800 10.5px var(--sans);
  color: #fff;
  background: var(--oc-red);
  border-radius: 999px;
  padding: 1px 7px;
  white-space: nowrap;
}
.foot {
  position: sticky;
  bottom: 0;
  display: flex;
  gap: 12px;
  margin: 0;
  padding: 6px 0 2px 48px;
  font-size: 12px;
  background: linear-gradient(transparent, rgba(255, 255, 255, 0.95) 40%);
}
.foot .ot {
  color: var(--red-d);
  font-weight: 700;
}
.blk.movable {
  cursor: grab;
  touch-action: none;
}
.blk.pinned {
  cursor: not-allowed;
}
.blk.sel {
  outline: 2px solid var(--oc-blue);
  outline-offset: 1px;
}
.blk.moving {
  z-index: 4;
  opacity: 0.85;
  box-shadow: 0 14px 28px -12px rgba(14, 110, 142, 0.7);
}
.blk.out {
  opacity: 0.35;
}
.rz {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 6px;
  cursor: ns-resize;
}
.rz:hover {
  background: rgba(17, 138, 178, 0.25);
}
.ghost {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 4;
  border: 1.5px dashed var(--oc-blue);
  border-radius: 9px;
  background: rgba(222, 237, 243, 0.8);
  padding: 2px 9px;
  font: 800 12px var(--sans);
  color: var(--oc-dark-blue);
  pointer-events: none;
}
.remain {
  margin: 6px 2px 8px 48px;
  padding: 8px 10px 10px;
  border: 1.5px dashed rgba(17, 138, 178, 0.35);
  border-radius: 12px;
  background: rgba(222, 237, 243, 0.35);
}
.remain.hot {
  border-color: var(--oc-blue);
  background: rgba(17, 138, 178, 0.1);
}
.remain h3 {
  margin: 0 0 6px;
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-2);
}
.remain h3 span {
  font-family: var(--sans);
  letter-spacing: 0;
  text-transform: none;
  font-weight: 700;
  color: var(--ink-3);
}
.remain .hint {
  margin: 0;
  font-size: 12px;
  color: var(--ink-3);
}
.card {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin-top: 4px;
  padding: 4px 9px;
  border-radius: 9px;
  font-size: 13px;
  line-height: 16px;
  white-space: nowrap;
  background: #fff;
  border: 1.5px dashed rgba(17, 138, 178, 0.55);
  cursor: grab;
  touch-action: none;
}
.card.done,
.card.todaydone {
  color: var(--ink-2);
  border-color: rgba(6, 214, 160, 0.45);
}
.card.inprogress {
  box-shadow: inset 3px 0 0 var(--oc-yellow);
}
.card.placing {
  opacity: 0.45;
}
.card .tg {
  font-weight: 800;
  color: var(--oc-dark-blue);
  flex: none;
}
.card .bt {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card .d {
  font-weight: 800;
  font-size: 12px;
  flex: none;
}
/* Priority pill (P1–P4) and file badge (a task of another file, All files). */
.blk .ppill,
.card .ppill {
  flex: none;
  height: 15px;
  padding: 0 5px;
  font-size: 9.5px;
  font-style: normal;
  align-self: center;
}
.blk.done .ppill,
.blk.todaydone .ppill,
.card.done .ppill,
.card.todaydone .ppill {
  opacity: 0.55;
}
.fl {
  flex: none;
  align-self: center;
  padding: 0 6px;
  border-radius: 999px;
  font: 700 10px/15px var(--sans);
  color: var(--ink-2);
  background: rgba(31, 36, 48, 0.07);
  border: 1px solid rgba(31, 36, 48, 0.1);
}
/* On the solid dark-blue blocks (fixed tasks): an opaque light pill. */
.blk:not(.sugg):not(.done):not(.todaydone) .ppill {
  background: #fff;
}
.blk:not(.sugg):not(.done):not(.todaydone) .fl {
  color: #e6f4f8;
  background: rgba(255, 255, 255, 0.16);
  border-color: rgba(255, 255, 255, 0.25);
}
.foot .muted {
  color: var(--ink-3);
}
</style>
