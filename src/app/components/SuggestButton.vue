<script setup lang="ts">
/**
 * "Suggest my day": lays the day's tasks out on the working hours, on the
 * timeline and in the View agenda. With Grok set up in Settings, Grok is asked
 * for the timetable. Display only; click again to clear. With several files
 * open, a switch picks what is laid out: this file's day, or all open files'.
 */
import { computed } from "vue";
import type { TabState } from "../state";
import { ui } from "../ui";
import { grokActive, grokView, waitSeconds } from "../grok";
import { setSuggestScope, toggleSuggest } from "../suggest";
import { manualPlanFor } from "../manualPlan";
import { planScope, planTabs } from "../planDay";

const props = defineProps<{ tab: TabState; date: string; today: string; block?: boolean }>();

const grok = computed(() => (ui.suggestOn && grokActive() ? grokView(props.tab, props.date).status : null));
const manual = computed(() => ui.suggestOn && !!manualPlanFor(props.tab, props.date));
/** Files the "All files" scope would merge (the switch shows when there are several). */
const files = computed(() => planTabs().map((t) => t.title));
const scope = computed(() => planScope());
const title = computed(() => {
  if (ui.suggestOn) return "Clear the suggested layout (Ctrl+J)";
  return grokActive() ? "Ask Grok to plan the day (Ctrl+J)" : "Lay the day out on your working hours (Ctrl+J)";
});
</script>

<template>
  <div class="sugwrap" :class="{ block }">
    <button class="sug" :class="{ on: ui.suggestOn }" :title="title" @click.stop="toggleSuggest(tab, date, today)">
      <span v-if="grok === 'loading'" class="spin" aria-hidden="true"></span>
      <svg v-else class="spk" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.5l2.1 6.2 6.4 2.3-6.4 2.3L12 19.5l-2.1-6.2-6.4-2.3 6.4-2.3z" :fill="ui.suggestOn ? '#0e6e8e' : '#fff'" />
        <path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="#FFD166" />
      </svg>
      <template v-if="grok === 'loading'">Asking Grok… {{ waitSeconds }} s · <u>Cancel</u></template>
      <template v-else-if="manual">Your layout · <u>Clear</u></template>
      <template v-else-if="grok === 'ok'">Suggested by Grok · <u>Clear</u></template>
      <template v-else-if="ui.suggestOn">Suggested · <u>Clear</u></template>
      <template v-else>Suggest my day</template>
      <kbd>Ctrl+J</kbd>
    </button>
    <div v-if="files.length > 1" class="scope" role="radiogroup" aria-label="What Suggest my day lays out">
      <button
        role="radio"
        :aria-checked="scope === 'tab'"
        :class="{ on: scope === 'tab' }"
        :title="`Lay out ${tab.title} only`"
        @click.stop="setSuggestScope(tab, date, today, 'tab')"
      >
        This file
      </button>
      <button
        role="radio"
        :aria-checked="scope === 'all'"
        :class="{ on: scope === 'all' }"
        :title="`Lay out the day of every open file: ${files.join(', ')}`"
        @click.stop="setSuggestScope(tab, date, today, 'all')"
      >
        All files · {{ files.length }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.sugwrap {
  position: relative;
  display: inline-block;
}
.sugwrap.block,
.sugwrap.block .sug {
  display: flex;
  width: 100%;
  justify-content: center;
}
.sugwrap.block {
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
/* This file | All files */
.scope {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.7);
  border: 1px solid var(--line-2);
}
.scope button {
  height: 22px;
  padding: 0 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-2);
  white-space: nowrap;
}
.scope button:hover:not(.on) {
  color: var(--ink);
}
.scope button.on {
  background: var(--accent-bg);
  color: var(--oc-dark-blue);
}
.sug {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  height: 44px;
  padding: 0 16px 0 13px;
  border-radius: 999px;
  color: #fff;
  font-weight: 800;
  font-size: 14.5px;
  white-space: nowrap;
  border: 2px solid transparent;
  background:
    linear-gradient(135deg, #0e6e8e, #118ab2) padding-box,
    linear-gradient(90deg, var(--oc-mint), var(--oc-yellow), var(--oc-red), var(--oc-blue)) border-box;
  box-shadow: 0 12px 26px -12px rgba(14, 110, 142, 0.9);
}
.sug:hover {
  filter: brightness(1.06);
}
.spk {
  width: 18px;
  height: 18px;
  flex: none;
}
.sug kbd {
  background: rgba(255, 255, 255, 0.18);
  color: #e6f4f8;
  border: 0;
}
.sug.on {
  color: var(--oc-dark-blue);
  background:
    linear-gradient(#fff, #fff) padding-box,
    linear-gradient(90deg, var(--oc-mint), var(--oc-yellow), var(--oc-red), var(--oc-blue)) border-box;
  box-shadow: none;
}
.spin {
  width: 16px;
  height: 16px;
  flex: none;
  border-radius: 50%;
  border: 2px solid rgba(14, 110, 142, 0.25);
  border-top-color: var(--oc-dark-blue);
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.sug.on u {
  text-decoration-thickness: 1.5px;
  text-underline-offset: 3px;
}
.sug.on kbd {
  background: var(--surface-3);
  color: var(--ink-2);
}
</style>
