<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { Status, Target } from "@/core/model";
import { STATUS_LABEL } from "@/core/model";
import { splitStatus } from "@/core/parse";
import { mutate, type TabState } from "../state";
import { addTask } from "@/core/ops";

const props = defineProps<{ tab: TabState; target: Target; afterId: string | null }>();
const text = ref("");
const input = ref<HTMLInputElement | null>(null);

/** The draft object this row was created for; a chained draft replaces it and must not be closed by our blur. */
const mine = props.tab.draft;
onMounted(() => input.value?.focus());

const preview = computed<Status | null>(() => (text.value.includes("//") ? splitStatus(text.value, true).status : null));

function close(): void {
  if (props.tab.draft === mine) props.tab.draft = null;
}

function commit(andNew: boolean): void {
  const { body, status } = splitStatus(text.value.trim(), true);
  if (body === "") {
    close();
    return;
  }
  const task = mutate(props.tab, (d) => addTask(d, props.target, body, { afterId: props.afterId ?? undefined, status: status ?? "todo" }));
  props.tab.selectedId = task.id;
  props.tab.focusTarget = props.target;
  text.value = "";
  if (andNew) props.tab.draft = { target: props.target, afterId: task.id };
  else close();
}

function onKey(e: KeyboardEvent): void {
  if (e.key === "Enter") {
    e.preventDefault();
    commit(e.shiftKey || e.ctrlKey || e.metaKey);
  } else if (e.key === "Escape") {
    e.preventDefault();
    close();
  }
}
</script>

<template>
  <div class="draft" @click.stop>
    <span class="dash">–</span>
    <input
      ref="input"
      v-model="text"
      class="edit"
      spellcheck="false"
      placeholder="OPS-42: Renew certificates @16:00 - 30min   (Enter to add · Shift+Enter to add another · // Done sets the status)"
      @keydown="onKey"
      @blur="commit(false)"
    />
    <span v-if="preview" class="pill" :class="preview">{{ STATUS_LABEL[preview] }} ↵</span>
  </div>
</template>

<style scoped>
.draft {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: var(--row-h);
  padding: 2px 6px 2px 20px;
}
.dash {
  color: var(--muted);
}
.edit {
  flex: 1 1 auto;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--oc-blue);
  border-radius: 7px;
  background: var(--surface);
  outline: none;
  font-family: var(--mono);
  font-size: 12.5px;
  box-shadow: 0 0 0 3px rgba(17, 138, 178, 0.18);
}
.pill {
  height: 19px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  border: 1px solid var(--line-2);
  color: var(--muted);
}
.pill.inprogress {
  background: var(--gold-bg);
  color: var(--gold);
  border-color: transparent;
}
.pill.todaydone {
  background: var(--td-bg);
  color: var(--td-ink);
  border-color: transparent;
}
.pill.done {
  background: var(--sage-bg);
  color: var(--sage);
  border-color: transparent;
}
.pill.cancelled {
  background: rgba(31, 36, 48, 0.07);
  border-color: transparent;
}
</style>
