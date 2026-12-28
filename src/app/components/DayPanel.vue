<script setup lang="ts">
/**
 * The day tile of the right column, shared by the Text and View modes: day
 * name + TODAY badge, planned / done, Suggest my day, and the scrolling
 * timeline of the day (suggested layout when Suggest is on).
 */
import { computed, ref } from "vue";
import { WEEKDAY_NAMES } from "@/core/model";
import { fromISO, weekdayOf } from "@/core/dates";
import { findDay } from "@/core/ops";
import { fmtMinutes, totalsOf } from "@/core/stats";
import type { TabState } from "../state";
import { suggestState, workingRangesOf } from "../suggest";
import { askGrok, dismissGrokNote, grokActive, waitSeconds } from "../grok";
import { resetManual } from "../manualPlan";
import { planDay } from "../planDay";
import SuggestButton from "./SuggestButton.vue";
import Timeline from "./Timeline.vue";

const props = defineProps<{ tab: TabState; date: string; today: string }>();

const label = computed(() => `${WEEKDAY_NAMES[weekdayOf(props.date)]} ${fromISO(props.date).getDate()}`);
const isToday = computed(() => props.date === props.today);
const day = computed(() => findDay(props.tab.doc, props.date));
/** The day in the Suggest scope: this file, or all open files. */
const plan = computed(() => planDay(props.tab, props.date));
const totals = computed(() => (plan.value ? totalsOf(plan.value.items) : null));
const hours = computed(() => workingRangesOf(props.date));
const sstate = computed(() => suggestState(props.tab, props.date, props.today));
const suggestion = computed(() => (sstate.value.kind === "ok" ? sstate.value.suggestion : null));
const grok = computed(() => (sstate.value.kind === "ok" ? sstate.value.grok : null));
/** The layout was adjusted by hand (and Grok is not busy answering again). */
const manual = computed(
  () => sstate.value.kind === "ok" && sstate.value.source === "manual" && grok.value?.status !== "loading" && grok.value?.status !== "error",
);
const expanded = ref(false);
const k = (n: number) => n.toLocaleString("en-US");
/** "answered in 48 s · 3,900 reasoning tokens · 1,250 in / 420 out · grok-4" */
const statsLine = computed(() => {
  const st = grok.value?.stats;
  if (!st) return "";
  const secs = st.ms < 10_000 ? (st.ms / 1000).toFixed(1) : Math.round(st.ms / 1000).toString();
  const parts = [`answered in ${secs} s`];
  if (st.reasoningTokens) parts.push(`${k(st.reasoningTokens)} reasoning tokens`);
  if (st.promptTokens || st.completionTokens) parts.push(`${k(st.promptTokens)} in / ${k(st.completionTokens)} out`);
  parts.push(st.effort ? `${st.model} (effort ${st.effort})` : st.model);
  return parts.join(" · ");
});
const emptyKind = computed(() => (sstate.value.kind === "noDay" || sstate.value.kind === "empty" ? sstate.value.kind : null));
</script>

<template>
  <aside class="tp glass">
    <div class="tph">
      <h2 class="h1">{{ label }}</h2>
      <span v-if="isToday" class="badge">TODAY</span>
    </div>
    <div class="tpm">
      <b>{{ fmtMinutes(totals?.planned ?? 0) }}</b> planned ·
      <b class="g">{{ fmtMinutes(totals?.done ?? 0) }}</b> done
      <span v-if="plan?.scope === 'all'" class="files" title="Totals and suggestion cover the day of every open file">· {{ plan.files }} files</span>
    </div>
    <SuggestButton block :tab="tab" :date="date" :today="today" />
    <div v-if="manual" class="gk mini">
      <span><span class="who">Your layout</span> · adjusted by hand</span>
      <button class="lnk" title="Drop your changes and go back to the suggested layout" @click="resetManual(tab, date)">Reset</button>
      <button v-if="grokActive()" class="lnk2" title="Ask Grok for a new plan (replaces your changes)" @click="askGrok(tab, date, today)">
        Ask Grok
      </button>
    </div>
    <div v-else-if="grok && grok.status === 'ok' && grok.dismissed && grok.stale" class="gk mini">
      <span class="stale">outdated</span>
      <button class="lnk" title="Ask Grok again with the current tasks" @click="askGrok(tab, date, today)">Ask again</button>
    </div>
    <div v-else-if="grok && !(grok.status === 'ok' && grok.dismissed)" class="gk" :class="grok.status">
      <template v-if="grok.status === 'none'">
        <span class="who">Local layout</span> for {{ label }}<template v-if="plan?.scope === 'all'"> · {{ plan.files }} files</template>.
        <button class="lnk" @click="askGrok(tab, date, today)">Ask Grok</button>
      </template>
      <template v-else-if="grok.status === 'loading'">
        <span class="who">Grok</span> ({{ grok.model }}) is planning {{ label }}… {{ waitSeconds }} s. The local layout is shown meanwhile;
        it gives up after 2 min.
      </template>
      <template v-else-if="grok.status === 'error'">
        <span class="who">Grok failed</span> <span class="err">{{ grok.error }}</span> <i>Model {{ grok.model }} · local layout shown.</i>
        <button class="lnk" @click="askGrok(tab, date, today)">Retry</button>
      </template>
      <template v-else>
        <p :class="{ clamp: !expanded }" :title="grok.summary" @click="expanded = !expanded">
          <span class="who">Grok</span> {{ grok.summary || "Here is a plan for the day." }}
        </p>
        <span v-if="grok.stale" class="stale">outdated</span>
        <button class="lnk" :title="'Ask Grok again with the current tasks'" @click="askGrok(tab, date, today)">Ask again</button>
        <button class="x" title="Close this note (the plan stays)" @click="dismissGrokNote(tab, date)">✕</button>
        <span v-if="statsLine" class="stats" :title="'Time and tokens of this answer (as reported by xAI)'">{{ statsLine }}</span>
      </template>
    </div>
    <Timeline
      :tab="tab"
      :date="date"
      :today="today"
      :day="day"
      :is-today="isToday"
      :ranges="hours.ranges"
      :off="hours.off"
      :suggestion="suggestion"
      :plan="plan"
      :reasons="grok?.reasons"
      :empty-kind="emptyKind"
    />
  </aside>
</template>

<style scoped>
.tp {
  flex: 0 0 440px;
  /* 440px is the width whatever the content: a long task title must not widen the pane. */
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 12px 8px 14px;
  background: rgba(255, 255, 255, 0.66);
}
.tph {
  display: flex;
  align-items: center;
  gap: 10px;
}
.h1 {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 19px;
  letter-spacing: -0.02em;
  white-space: nowrap;
  color: var(--ink);
}
.badge {
  font-family: var(--wordmark);
  font-weight: 800;
  font-size: 10px;
  letter-spacing: 0.14em;
  color: #fff;
  background: var(--oc-dark-blue);
  border-radius: 999px;
  padding: 4px 10px;
}
.tpm {
  font-size: 12.5px;
  color: var(--ink-2);
  margin: 4px 0 10px;
}
.tpm b {
  color: var(--ink);
}
.tpm b.g {
  color: var(--mint-d);
}
.tpm .files {
  color: var(--ink-3);
}
.tp :deep(.sugwrap) {
  margin-bottom: 8px;
}
.gk {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: -2px 0 8px;
  padding: 7px 10px;
  border-radius: 10px;
  background: rgba(222, 237, 243, 0.7);
  font-size: 12px;
  line-height: 1.4;
  color: var(--ink-2);
}
.gk.error {
  background: rgba(239, 71, 111, 0.08);
  color: var(--red-d);
}
.gk p {
  flex: 1 1 100%;
  margin: 0;
  cursor: pointer;
}
.gk p.clamp {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.who {
  font-weight: 800;
  color: var(--oc-dark-blue);
}
.gk.error .who {
  color: var(--red-d);
}
.gk .err {
  user-select: text;
  word-break: break-word;
}
.gk i {
  font-style: normal;
  color: var(--ink-3);
}
.stale {
  font: 800 10.5px var(--sans);
  color: var(--yellow-d);
  background: rgba(255, 209, 102, 0.3);
  border-radius: 999px;
  padding: 1px 8px;
}
.gk.mini {
  align-items: center;
  padding: 3px 10px;
}
.stats {
  flex: 1 1 100%;
  font-size: 11px;
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
  user-select: text;
}
.x {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  font-size: 11px;
  color: var(--ink-3);
  display: grid;
  place-items: center;
}
.x:hover {
  background: rgba(31, 36, 48, 0.08);
  color: var(--ink);
}
.lnk2 {
  font: 800 12px var(--sans);
  color: var(--oc-dark-blue);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.lnk {
  margin-left: auto;
  font: 800 12px var(--sans);
  color: var(--oc-dark-blue);
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
